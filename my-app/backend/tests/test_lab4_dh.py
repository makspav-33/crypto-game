import json
import subprocess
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

    def send_key(self, to, exponent):
        self.step('send', to=to, exponent=exponent, public=pow(5, exponent, 23))

    def trace_keys(self, choices=(('Bob', 4), ('Alice', 3))):
        for to, exponent in choices:
            self.assertEqual(self.state['stage'], 'alice_wire' if to == 'Bob' else 'bob_wire')
            self.step('send', 422, to=to, exponent=exponent, public=pow(5, exponent, 23))
            self.step('capture')
            self.step('capture', 422)
            self.send_key(to, exponent)
            self.assertEqual(self.state['stage'], 'to_bob' if to == 'Bob' else 'to_alice')
            self.assertNotIn('sessions', self.state)
            self.step('play', 422)
            self.step('continue' if to == 'Bob' else 'establish')
        self.assertEqual(self.state['stage'], 'split')

    def capture_payment(self):
        self.trace_keys()
        self.step('play')
        self.step('capture')
        self.assertNotIn('source', self.state)
        self.assertNotIn('draft', self.state)

    def ready_to_deliver(self):
        self.capture_payment()
        source = relay.open_record(self.state['packet'], self.state['sessions'], 'K1')
        self.step('decrypt', key='K1', proof=source)
        draft = source.replace('4821', '9007')
        self.step('encrypt', key='K2', text=draft)

    def ledger(self):
        with closing(auth.get_db_connection()) as db:
            return tuple(db.execute("""SELECT balance,
                (SELECT COUNT(*) FROM completed_contracts WHERE contract_id=? AND user_id=users.id)
                FROM users WHERE username='analyst'""", (relay.CONTRACT,)).fetchone())

    def test_each_endpoint_derives_the_same_secret_as_its_relay(self):
        for a, b in ((3, 4), (7, 9), (5, 2)):
            self.trace_keys((('Bob', b), ('Alice', a)))
            secrets = self.state['sessions']
            self.assertEqual(secrets, {'K1': pow(8, a, 23), 'K2': pow(19, b, 23)})
            self.assertEqual(secrets['K1'], pow(self.state['sent']['Alice']['public'], 6, 23))
            self.assertEqual(secrets['K2'], pow(self.state['sent']['Bob']['public'], 15, 23))
            self.step('play')
            self.step('capture')
            self.assertEqual(relay.open_record(self.state['packet'], secrets, 'K1'), relay.PAYMENT)
            # (5, 2) yields the same numeric DH secret for both sessions in this group.
            self.step('decrypt', 422, key='K2', proof=relay.PAYMENT)
            self.step('reset')

    def test_action_order_identity_type_and_resume(self):
        self.assertEqual(self.client.post('/api/lab4/session').status_code, 401)
        self.assertEqual(self.client.post('/api/lab4/action', json=self.body('capture')).status_code, 401)
        for value in ([], False, 'opaque'):
            self.assertEqual(self.client.post('/api/lab4/action', json=value, headers=self.headers).status_code, 400)
        self.assertEqual(self.client.post('/api/lab4/mitm-simulate', json={}).status_code, 404)
        for action in ('identify', 'decrypt', 'encrypt', 'deliver', 'verify', 'defend', 'finish'):
            self.step(action, 422, success=True, text='ACC-9007', k1=12, k2=10)
        foreign = self.register('second')
        self.client.post('/api/lab4/session', headers=foreign)
        self.assertEqual(self.client.post('/api/lab4/action', headers=foreign, json=self.body('capture')).status_code, 409)
        self.step('capture')
        self.step('send', 422, to='Alice', exponent=9, public=11)
        for value in (8, None, True, 11.0, [], '11'):
            self.step('send', 422, to='Bob', exponent=9, public=value)
        for exponent in (False, 0, 22, '9', 1.5):
            self.step('send', 422, to='Bob', exponent=exponent, public=11)
        self.step('send', 422, to='Bob', exponent=6, public=8)
        self.send_key('Bob', 9)
        self.assertNotIn('sessions', self.state)
        self.assertEqual(self.resume()['sent'], {'Bob': {'exponent': 9, 'public': 11}})
        self.step('send', 422, to='Bob', exponent=9, public=11)
        self.step('continue')
        self.step('capture')
        self.step('send', 422, to='Alice', exponent=9, public=11)
        self.step('play', 422)
        self.assertEqual(self.ledger(), (0, 0))
        self.assertEqual(self.resume(), self.state)

    def test_crypto_failures_then_success(self):
        self.capture_payment()
        packet = self.state['packet']
        source = relay.open_record(packet, self.state['sessions'], 'K1')
        self.step('decrypt', 422, key='K2', proof=source)
        self.step('decrypt', 422, key='K1', proof='')
        self.step('decrypt', key='K1', proof=source)
        draft = source.replace('4821', '9007')
        for text in (source, draft.replace('1,000', '2,000'), 'ACC-9007', draft + ' pay twice'):
            self.step('encrypt', 422, key='K2', text=text)
        self.step('encrypt', 422, key='K1', text=draft)
        self.step('encrypt', key='K2', text=draft)
        stale = self.state['packet']
        self.assertEqual(self.resume()['packet'], stale)
        self.step('edit')
        self.assertNotIn('packet', self.state)
        self.step('deliver', 422, packet=stale)
        self.step('encrypt', key='K2', text=draft)
        self.step('deliver', 422, packet=stale)
        outgoing = self.state['packet']
        self.assertNotEqual(outgoing['iv'], packet['iv'])
        ciphertext = outgoing['ciphertext']
        damaged = f'{int(ciphertext[:2], 16) ^ 1:02x}' + ciphertext[2:]
        for invalid in (None, packet, {}, {**outgoing, 'iv': 'x' * 24},
                        {**outgoing, 'ciphertext': damaged}):
            self.step('deliver', 422, packet=invalid)
        self.assertEqual(self.ledger(), (0, 0))
        self.step('deliver', packet=outgoing)
        self.assertEqual(self.state['received'], draft)
        self.assertEqual(self.state['balance'], 1000)
        self.assertEqual(self.ledger(), (1000, 1))
        self.step('defend')
        self.assertIn('authentic', self.step('verify', public=8)['notice'])
        self.step('verify', public=self.state['sent']['Bob']['public'])
        self.assertEqual(self.state['stage'], 'blocked')
        self.assertEqual(self.ledger(), (1000, 1))

    def test_web_crypto_opens_both_server_packets(self):
        self.capture_payment()
        script = """
          import { readFileSync } from 'node:fs';
          import { decryptMessage, deriveMessageKey } from './src/utils/dh.js';
          const { packet, secret, session } = JSON.parse(readFileSync(0, 'utf8'));
          process.stdout.write(await decryptMessage(packet, await deriveMessageKey(secret, session)));
        """
        for session in ('K1', 'K2'):
            payload = {'packet': self.state['packet'], 'secret': self.state['sessions'][session], 'session': session}
            opened = subprocess.run(['node', '--input-type=module', '-e', script],
                                    cwd=Path(__file__).resolve().parents[2] / 'frontend',
                                    input=json.dumps(payload), capture_output=True, text=True, check=True, timeout=30)
            if session == 'K1':
                self.step('decrypt', key=session, proof=opened.stdout)
                self.step('encrypt', key='K2', text=opened.stdout.replace('ACC-4821', 'ACC-9007'))
            else:
                self.assertEqual(opened.stdout, relay.EDITED_PAYMENT)
        self.step('deliver', packet=self.state['packet'])
        self.assertEqual(self.state['received'], relay.EDITED_PAYMENT)

    def test_existing_defense_checkpoint_keeps_its_completion(self):
        self.ready_to_deliver()
        self.step('deliver', packet=self.state['packet'])
        self.step('defend')
        with closing(auth.get_db_connection()) as db, db:
            db.execute('ALTER TABLE lab4_runs DROP COLUMN choices')
            db.execute('ALTER TABLE lab4_runs DROP COLUMN packet')
        relay.init_lab4_db()
        migrated = self.resume()
        self.assertEqual(migrated['stage'], 'signed')
        self.assertEqual(migrated['run'], self.state['run'])
        self.assertEqual(migrated['completion'], {'reward': 1000})
        self.assertEqual(migrated['sent']['Bob']['public'], 11)
        relay.init_lab4_db()
        self.assertEqual(self.resume(), migrated)
        self.state = migrated
        self.step('verify', public=11)
        self.step('finish')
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
        self.assertEqual(self.state['sent'], {})
        self.assertNotIn('sessions', self.state)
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
            self.step('verify', public=self.state['sent']['Bob']['public'])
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
