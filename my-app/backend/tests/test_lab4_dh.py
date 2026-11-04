"""Run with the existing unittest suite; no game database is modified."""

import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from flask import Flask

from crypto_logic.lab4_dh import MAX_PARAMETER, MISMATCH_ERROR, is_prime, lab4_bp, simulate_mitm


class DHAlgorithmTests(unittest.TestCase):
    def test_provided_vector(self):
        self.assertEqual(simulate_mitm(23, 5, 8, 19, 6), {'a2': 8, 'b1': 8, 'k1': 13, 'k2': 2})

    def test_shared_secret_algebra_for_small_group(self):
        p, g = 23, 5
        for a in range(1, p - 1):
            for b in range(1, p - 1):
                A, B = pow(g, a, p), pow(g, b, p)
                self.assertEqual(pow(B, a, p), pow(A, b, p))
                for e in (1, 6, p - 2):
                    actual = simulate_mitm(p, g, A, B, e)
                    self.assertEqual(actual['k1'], pow(actual['b1'], a, p))
                    self.assertEqual(actual['k2'], pow(actual['a2'], b, p))

    def test_primality_and_parameter_bounds(self):
        for prime in (5, 23, 47, 65537, MAX_PARAMETER):
            self.assertTrue(is_prime(prime))
        for composite in (0, 1, 4, 9, 25, 341, 561, 1105, 2147483645):
            self.assertFalse(is_prime(composite))
        for values in ((4, 2, 1, 1, 1), (25, 5, 8, 19, 6), (23, 1, 8, 19, 6),
                       (23, 5, 0, 19, 6), (23, 5, 8, 23, 6), (23, 5, 8, 19, 0),
                       (23, 5, 8, 19, 22), (MAX_PARAMETER + 1, 5, 8, 19, 6)):
            with self.subTest(values=values), self.assertRaises(ValueError):
                simulate_mitm(*values)

    def test_javascript_bigint_matches_python_pow(self):
        vectors = []
        for p in (5, 23, 47, 97, 65537, MAX_PARAMETER):
            for e in (1, 2, p - 2):
                vectors.append({'p': p, 'g': 2, 'A': p - 1, 'B': p // 2 + 1, 'e': e})
        script = """
          import { modPow } from './src/utils/dh.js';
          let input = ''; for await (const chunk of process.stdin) input += chunk;
          const output = JSON.parse(input).map(({p,g,A,B,e}) => ({
            a2: modPow(g,e,p), b1: modPow(g,e,p), k1: modPow(A,e,p), k2: modPow(B,e,p)
          }));
          process.stdout.write(JSON.stringify(output));
        """
        frontend = Path(__file__).resolve().parents[2] / 'frontend'
        result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=frontend,
                                input=json.dumps(vectors), capture_output=True, text=True, check=True, timeout=15)
        for vector, actual in zip(vectors, json.loads(result.stdout), strict=True):
            self.assertEqual(actual, simulate_mitm(vector['p'], vector['g'], vector['A'], vector['B'], vector['e']))


class DHRouteTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        app.config['TESTING'] = True
        app.register_blueprint(lab4_bp)
        self.client = app.test_client()
        self.solution = {'p': 23, 'g': 5, 'alice_public_A': 8, 'bob_public_B': 19,
                         'attacker_private_e': 6, 'submitted_k1': 13, 'submitted_k2': 2}

    def verify(self, data):
        return self.client.post('/api/lab4/mitm-simulate', json=data)

    def test_exact_success_response(self):
        response = self.verify(self.solution)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {
            'success': True, 'message': 'MITM INTERCEPTION SUCCESSFUL! Channel fully compromised.',
            'reward': 1000, 'flag': 'FLAG{dh_mitm_channel_pwned_2026}',
            'intercepted_keys': {'k1': 13, 'k2': 2},
        })

    def test_each_key_and_swapped_keys_rejected(self):
        for k1, k2 in ((12, 2), (13, 3), (2, 13)):
            response = self.verify({**self.solution, 'submitted_k1': k1, 'submitted_k2': k2})
            self.assertEqual(response.status_code, 422)
            self.assertEqual(response.json, {'success': False, 'error': MISMATCH_ERROR})

    def test_missing_fields_and_wrong_types(self):
        for field in self.solution:
            missing = self.solution.copy()
            del missing[field]
            with self.subTest(missing=field):
                self.assertEqual(self.verify(missing).status_code, 400)
            for value in (None, True, False, '6', 6.0, 1.5, [], {}, -1, 0, MAX_PARAMETER + 1):
                with self.subTest(field=field, value=value):
                    response = self.verify({**self.solution, field: value})
                    self.assertEqual(response.status_code, 400)
                    self.assertFalse(response.json['success'])

    def test_prime_and_group_range_validation(self):
        for overrides in ({'p': 25}, {'p': 3}, {'g': 1}, {'g': 22}, {'alice_public_A': 23},
                          {'bob_public_B': 23}, {'attacker_private_e': 22}, {'submitted_k1': 23}, {'submitted_k2': 23}):
            with self.subTest(overrides=overrides):
                self.assertEqual(self.verify({**self.solution, **overrides}).status_code, 400)

    def test_custom_valid_parameters_and_boundary_exponents(self):
        p, g = 47, 5
        A, B = pow(g, 4, p), pow(g, 9, p)
        for e in (1, 7, p - 2):
            response = self.verify({'p': p, 'g': g, 'alice_public_A': A, 'bob_public_B': B,
                                    'attacker_private_e': e, 'submitted_k1': pow(A, e, p), 'submitted_k2': pow(B, e, p)})
            self.assertEqual(response.status_code, 200)

    def test_invalid_json_and_non_objects(self):
        for data in (None, [], 1, 'bad'):
            self.assertEqual(self.verify(data).status_code, 400)
        self.assertEqual(self.client.post('/api/lab4/mitm-simulate', data='{', content_type='application/json').status_code, 400)
        self.assertEqual(self.client.get('/api/lab4/mitm-simulate').status_code, 405)

    def test_real_app_registers_lab4_without_touching_database(self):
        with patch('auth.init_db'), patch('lab1_routes.init_lab1_db'):
            from app import app
        self.assertEqual(app.test_client().post('/api/lab4/mitm-simulate', json=self.solution).status_code, 200)


if __name__ == '__main__':
    unittest.main()
