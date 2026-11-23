import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from flask import Flask

import auth
from crypto_logic import lab4_dh as relay
from lab1_routes import init_lab1_db


class PhantomRelayTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        database = patch.object(auth, 'DB_PATH', str(Path(tmp.name) / 'case.db'))
        database.start()
        self.addCleanup(database.stop)
        auth.init_db()
        init_lab1_db()
        relay.init_lab4_db()
        self.app = Flask(__name__)
        self.app.config['TESTING'] = True
        self.app.register_blueprint(auth.auth_bp)
        self.app.register_blueprint(relay.lab4_bp)
        self.client = self.app.test_client()
        self.headers = self.register('analyst')
        self.state = self.resume()

    def register(self, username):
        data = self.client.post('/api/auth/register', json={'username': username, 'password': 'demo'}).json
        return {'Authorization': 'Bearer ' + data['token']}

    def resume(self):
        return self.client.post('/api/lab4/session', headers=self.headers).json

    def body(self, action, **fields):
        return {'run': self.state['run'], 'revision': self.state['revision'], 'action': action, **fields}

    def step(self, action, status=200, **fields):
        response = self.client.post('/api/lab4/action', json=self.body(action, **fields), headers=self.headers)
        self.assertEqual(response.status_code, status, response.json)
        if status == 200:
            self.state = response.json
        else:
            self.assertEqual(self.resume(), self.state)
        return response.json

    def trace_keys(self):
        for expected in (11, 17):
            self.step('capture')
            self.step('identify', public=expected)
            self.step('trace')
        self.assertEqual(self.state['stage'], 'split')

    def capture_payment(self):
        self.trace_keys()
        self.step('play')
        self.step('capture')
        self.assertNotIn('source', self.state)
        self.assertNotIn('draft', self.state)

    def ready_to_deliver(self):
        self.capture_payment()
        source = relay.open_record(self.state['packet'], 'K1')
        self.step('decrypt', key='K1', proof=source)
        draft = source.replace('4821', '9007')
        self.step('reconstruct', text=draft)
        self.step('match', key='K2', proof=draft)

    def ledger(self):
        with closing(auth.get_db_connection()) as db:
            return tuple(db.execute("""SELECT balance,
                (SELECT COUNT(*) FROM completed_contracts WHERE contract_id=? AND user_id=users.id)
                FROM users WHERE username='analyst'""", (relay.CONTRACT,)).fetchone())

    def test_key_evidence_is_two_distinct_valid_exchanges(self):
        self.assertEqual([pow(5, e, 23) for e in (6, 15, 7, 9)], [8, 19, 17, 11])
        self.assertEqual(relay.SECRETS, {'K1': pow(8, 7, 23), 'K2': pow(19, 9, 23)})
        self.assertNotEqual(relay.SECRETS['K1'], relay.SECRETS['K2'])

    def test_action_order_identity_type_and_resume(self):
        self.assertEqual(self.client.post('/api/lab4/session').status_code, 401)
        self.assertEqual(self.client.post('/api/lab4/action', json=self.body('capture')).status_code, 401)
        for value in ([], False, 'opaque'):
            self.assertEqual(self.client.post('/api/lab4/action', json=value, headers=self.headers).status_code, 400)
        self.assertEqual(self.client.post('/api/lab4/mitm-simulate', json={}).status_code, 404)
        for action in ('identify', 'decrypt', 'reconstruct', 'deliver', 'verify', 'defend', 'finish'):
            self.step(action, 422, success=True, text='ACC-9007', k1=12, k2=10)
        foreign = self.register('second')
        self.client.post('/api/lab4/session', headers=foreign)
        self.assertEqual(self.client.post('/api/lab4/action', headers=foreign, json=self.body('capture')).status_code, 409)
        self.step('capture')
        for value in (8, 17, True, 11.0, [], '11'):
            self.step('identify', 422, public=value)
        self.assertEqual(self.ledger(), (0, 0))
        self.assertEqual(self.resume(), self.state)

    def test_crypto_failures_then_success(self):
        self.capture_payment()
        packet = self.state['packet']
        source = relay.open_record(packet, 'K1')
        self.step('decrypt', 422, key='K2', proof=source)
        self.step('decrypt', 422, key='K1', proof='')
        self.step('decrypt', key='K1', proof=source)
        draft = source.replace('4821', '9007')
        for text in (source, draft.replace('1,000', '2,000'), 'ACC-9007', draft + ' pay twice'):
            self.step('reconstruct', 422, text=text)
        self.step('reconstruct', text=draft)
        self.step('match', 422, key='K1', proof=draft)
        self.step('match', key='K2', proof=draft)
        outgoing = self.state['packet']
        self.assertNotEqual(outgoing['iv'], packet['iv'])
        for invalid in (None, packet, {}, {**outgoing, 'iv': 'x' * 24},
                        {**outgoing, 'ciphertext': '00' + outgoing['ciphertext'][2:]}):
            self.step('deliver', 422, packet=invalid)
        self.assertEqual(self.ledger(), (0, 0))
        self.step('deliver', packet=outgoing)
        self.assertEqual(self.state['received'], draft)
        self.assertEqual(self.state['balance'], 1000)
        self.assertEqual(self.ledger(), (1000, 1))
        self.step('defend')
        self.assertIn('authentic', self.step('verify', public=8)['notice'])
        self.step('verify', public=11)
        self.assertEqual(self.state['stage'], 'blocked')
        self.assertEqual(self.ledger(), (1000, 1))

    def test_parallel_delivery_reset_and_replay(self):
        self.ready_to_deliver()
        body = self.body('deliver', packet=self.state['packet'])

        def deliver(_):
            with self.app.test_client() as client:
                return client.post('/api/lab4/action', json=body, headers=self.headers).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(deliver, range(2))), [200, 409])
        self.state = self.resume()
        self.assertEqual(self.state['payout'], 1000)
        self.step('reset')
        self.assertEqual(set(self.state), {'stage', 'run', 'revision', 'completion'})
        self.assertEqual(self.state['completion'], {'reward': 1000})
        self.assertEqual(self.state['stage'], 'alice_wire')
        self.assertNotEqual(body['run'], self.state['run'])
        self.assertEqual(deliver(0), 409)
        self.ready_to_deliver()
        self.step('deliver', packet=self.state['packet'])
        self.assertEqual(self.state['payout'], 0)
        self.assertEqual(self.ledger(), (1000, 1))

    def test_receipt_survives_reopen_defense_replay_and_finish(self):
        self.ready_to_deliver()
        self.assertIsNone(self.state['completion'])
        self.step('finish', 422)
        self.step('deliver', packet=self.state['packet'])

        def reopen(expected_stage):
            self.client = self.app.test_client()
            self.state = self.resume()
            self.assertEqual(self.state['stage'], expected_stage)
            self.assertEqual(self.state['completion'], {'reward': 1000})
            self.assertEqual(self.state['balance'], 1000)
            self.assertEqual(self.ledger(), (1000, 1))

        reopen('complete')  # Leaving immediately after delivery is sufficient.
        self.step('defend')
        reopen('signed')
        self.step('finish')  # The optional exercise can also be left unfinished.
        reopen('complete')
        for _ in range(2):
            self.step('defend')
            self.step('verify', public=8)
            self.step('verify', public=11)
            reopen('blocked')
        finish = self.body('finish')
        self.step('finish')
        self.assertEqual(self.client.post('/api/lab4/action', json=finish, headers=self.headers).status_code, 409)
        reopen('complete')
        self.assertEqual(self.state['payout'], 1000)

    def test_failed_wallet_write_rolls_back_delivery_and_can_retry(self):
        self.ready_to_deliver()
        with closing(auth.get_db_connection()) as db, db:
            db.execute("""CREATE TRIGGER wallet_offline BEFORE UPDATE OF balance ON users
                          BEGIN SELECT RAISE(ABORT, 'wallet offline'); END""")
        with self.assertLogs(self.app.logger, level='ERROR'):
            failure = self.step('deliver', 503, packet=self.state['packet'])
        self.assertIn('checkpoint', failure['error'])
        self.assertIsNone(self.state['completion'])
        self.assertEqual(self.ledger(), (0, 0))
        with closing(auth.get_db_connection()) as db, db:
            db.execute('DROP TRIGGER wallet_offline')
        self.step('deliver', packet=self.state['packet'])
        self.assertEqual(self.state['stage'], 'complete')
        self.assertEqual(self.ledger(), (1000, 1))


if __name__ == '__main__':
    unittest.main()
