"""Run: venv/Scripts/python.exe -m unittest discover -s tests -v"""

import json
from pathlib import Path
import subprocess
import time
import unittest
import warnings

import jwt
from flask import Flask

from crypto_logic.lab2_jwt import DEFAULT_SECRET, SIGNATURE_ERROR, lab2_bp


class Lab2JWTTests(unittest.TestCase):
    def setUp(self):
        # Standalone blueprint tests never initialize or modify the game's database.
        self.app = Flask(__name__)
        self.app.config['TESTING'] = True
        self.app.register_blueprint(lab2_bp)
        self.client = self.app.test_client()
        self.warning_context = warnings.catch_warnings()
        self.warning_context.__enter__()
        warnings.simplefilter('ignore', getattr(jwt, 'InsecureKeyLengthWarning', Warning))
        self.addCleanup(self.warning_context.__exit__, None, None, None)

    def signed(self, role='admin', secret=DEFAULT_SECRET, exp=None, algorithm='HS256'):
        return jwt.encode({
            'user_id': 102, 'username': 'guest_operator', 'role': role,
            'exp': int(time.time()) + 3600 if exp is None else exp,
        }, secret, algorithm=algorithm)

    def vault(self, token):
        return self.client.post('/api/lab2/admin-vault', json={'token': token})

    def test_intercepted_token_and_guest_rejection(self):
        response = self.client.get('/api/lab2/get-target-token')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers['Cache-Control'], 'no-store')
        token = response.json['token']
        self.assertEqual(jwt.get_unverified_header(token), {'alg': 'HS256', 'typ': 'JWT'})
        claims = jwt.decode(token, DEFAULT_SECRET, algorithms=['HS256'])
        self.assertEqual(claims['user_id'], 102)
        self.assertEqual(claims['username'], 'guest_operator')
        self.assertEqual(claims['role'], 'user')
        self.assertAlmostEqual(claims['exp'], time.time() + 3600, delta=3)
        denial = self.vault(token)
        self.assertEqual(denial.status_code, 403)
        self.assertEqual(denial.json['error'], 'Access denied. Required role: admin')

    def test_admin_success(self):
        response = self.vault(self.signed())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {
            'success': True, 'message': 'ACCESS GRANTED! System intercepted.',
            'reward': 500, 'flag': 'FLAG{jwt_master_key_cracked}',
        })

    def test_wrong_key(self):
        response = self.vault(self.signed(secret='wrong-key'))
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json['error'], SIGNATURE_ERROR)

    def test_payload_edit_without_resigning(self):
        guest = self.signed(role='user').split('.')
        admin = self.signed().split('.')
        response = self.vault(f'{guest[0]}.{admin[1]}.{guest[2]}')
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json['error'], SIGNATURE_ERROR)

    def test_expired(self):
        response = self.vault(self.signed(exp=int(time.time()) - 1))
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json['error'], 'Token expired')

    def test_signature_checked_before_expiration(self):
        response = self.vault(self.signed(secret='wrong-key', exp=1))
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json['error'], SIGNATURE_ERROR)

    def test_missing_or_invalid_expiration(self):
        invalid_claims = [{'role': 'admin'}] + [
            {'role': 'admin', 'exp': value} for value in ('invalid', None, [], {}, float('inf'))
        ]
        for claims in invalid_claims:
            with self.subTest(claims=claims):
                token = jwt.encode(claims, DEFAULT_SECRET, algorithm='HS256')
                self.assertEqual(self.vault(token).status_code, 401)

    def test_other_algorithms_rejected(self):
        tokens = [self.signed(algorithm='HS384'), jwt.encode({'role': 'admin'}, None, algorithm='none')]
        for token in tokens:
            with self.subTest(token=token):
                self.assertEqual(self.vault(token).status_code, 401)

    def test_malformed_token(self):
        self.assertEqual(self.vault('broken.token.value').status_code, 401)

    def test_invalid_request_bodies(self):
        for body in ([], {}, {'token': ''}, {'token': 102}, {'token': None}, {'token': '  '}):
            with self.subTest(body=body):
                self.assertEqual(self.client.post('/api/lab2/admin-vault', json=body).status_code, 400)
        self.assertEqual(self.client.post('/api/lab2/admin-vault', data='bad').status_code, 400)

    def test_configurable_secret(self):
        self.app.config['LAB2_JWT_SECRET'] = 'a-different-training-secret'
        token = self.client.get('/api/lab2/get-target-token').json['token']
        jwt.decode(token, self.app.config['LAB2_JWT_SECRET'], algorithms=['HS256'])
        self.assertEqual(self.vault(self.signed()).status_code, 401)
        self.assertEqual(self.vault(self.signed(secret=self.app.config['LAB2_JWT_SECRET'])).status_code, 200)

    def test_browser_signer_interoperates_with_vault(self):
        frontend = Path(__file__).resolve().parents[2] / 'frontend'
        script = """
            import { signJwt, decodeSegment } from './src/utils/lab2Jwt.js';
            const payload = {role: 'admin', username: 'Оператор 🔐', exp: Math.floor(Date.now()/1000)+3600};
            const token = await signJwt({alg: 'HS256', typ: 'JWT'}, payload, 'FirstnameLastname');
            if (decodeSegment(token.split('.')[1]).username !== payload.username) throw Error('UTF-8 mismatch');
            process.stdout.write(JSON.stringify({token}));
        """
        completed = subprocess.run(
            ['node', '--input-type=module', '-e', script], cwd=frontend,
            capture_output=True, text=True, check=True, timeout=15,
        )
        response = self.vault(json.loads(completed.stdout)['token'])
        self.assertEqual(response.status_code, 200)


if __name__ == '__main__':
    unittest.main()
