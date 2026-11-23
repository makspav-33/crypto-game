"""S-DES known vectors, independent encryption oracle, API and JS parity tests."""

import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from flask import Flask

from crypto_logic.lab3_sdes import (
    IP, IP_INVERSE, decrypt_block, generate_keys, lab3_bp, permute,
)


def reference_encrypt(plaintext, key):
    """Independent integer-based encryption oracle (K1 then K2)."""
    def permutation(value, width, table):
        result = 0
        for position in table:
            result = (result << 1) | ((value >> (width - position)) & 1)
        return result

    p10 = permutation(key, 10, [3, 5, 2, 7, 4, 10, 1, 9, 8, 6])
    left, right = p10 >> 5, p10 & 31
    keys = []
    for shift in (1, 2):
        left = ((left << shift) | (left >> (5 - shift))) & 31
        right = ((right << shift) | (right >> (5 - shift))) & 31
        keys.append(permutation((left << 5) | right, 10, [6, 3, 7, 4, 8, 5, 10, 9]))
    s0 = [1, 0, 3, 2, 3, 2, 1, 0, 0, 2, 1, 3, 3, 1, 3, 2]
    s1 = [0, 1, 2, 3, 2, 0, 1, 3, 3, 0, 1, 0, 2, 1, 0, 3]

    def substitution(value, table):
        row = ((value & 8) >> 2) | (value & 1)
        column = (value >> 1) & 3
        return table[4 * row + column]

    block = permutation(plaintext, 8, [2, 6, 3, 1, 4, 8, 5, 7])
    for index, round_key in enumerate(keys):
        left, right = block >> 4, block & 15
        mixed = permutation(right, 4, [4, 1, 2, 3, 2, 3, 4, 1]) ^ round_key
        combined = (substitution(mixed >> 4, s0) << 2) | substitution(mixed & 15, s1)
        left ^= permutation(combined, 4, [2, 4, 3, 1])
        block = (left << 4) | right if index == 1 else (right << 4) | left
    return permutation(block, 8, [4, 1, 3, 5, 7, 2, 8, 6])


class SDESAlgorithmTests(unittest.TestCase):
    def test_mission_target_trace(self):
        trace = decrypt_block('1010000010', '10111101')
        self.assertEqual(trace['key_schedule'], {
            'p10': '1000001100', 'ls1': '0000111000', 'k1': '10100100',
            'ls2': '0010000011', 'k2': '01000011',
        })
        self.assertEqual(trace['ip'], '01111110')
        self.assertEqual(trace['round1']['expanded'], '01111101')
        self.assertEqual(trace['round1']['mixed'], '00111110')
        self.assertEqual(trace['round1']['s0'], {
            'input': '0011', 'row': 1, 'column': 1, 'value': 2, 'output': '10',
        })
        self.assertEqual(trace['round1']['s1']['output'], '00')
        self.assertEqual(trace['round1']['p4'], '0001')
        self.assertEqual(trace['round1']['output'], '01101110')
        self.assertEqual(trace['sw'], '11100110')
        self.assertEqual(trace['round2']['output'], '00010110')
        self.assertEqual(trace['plaintext'], '10001001')

    def test_known_encryption_vector(self):
        self.assertEqual(reference_encrypt(int('11010111', 2), int('1010000010', 2)), int('10101000', 2))
        self.assertEqual(decrypt_block('1010000010', '10101000')['plaintext'], '11010111')

    def test_permutation_inverse_for_every_block(self):
        for value in range(256):
            bits = format(value, '08b')
            self.assertEqual(permute(permute(bits, IP), IP_INVERSE), bits)

    def test_all_keys_against_independent_encryptor(self):
        for key in range(1024):
            for plaintext in (0, 255, (key * 73) % 256):
                ciphertext = reference_encrypt(plaintext, key)
                trace = decrypt_block(format(key, '010b'), format(ciphertext, '08b'))
                self.assertEqual(trace['plaintext'], format(plaintext, '08b'), (key, plaintext))

    def test_every_block_for_representative_keys(self):
        for key in (0, 1, 341, 642, 1023):
            for plaintext in range(256):
                ciphertext = reference_encrypt(plaintext, key)
                self.assertEqual(decrypt_block(format(key, '010b'), format(ciphertext, '08b'))['plaintext'], format(plaintext, '08b'))

    def test_invalid_inputs_rejected(self):
        for value in (None, 1010000010, [], '', '101000001', '10100000100', '101000001x', '1010000010\n'):
            with self.subTest(key=value), self.assertRaises(ValueError):
                generate_keys(value)
        for value in ('', '1011110', '101111010', '1011110x', '10111101\n', None, 189):
            with self.subTest(ciphertext=value), self.assertRaises(ValueError):
                decrypt_block('1010000010', value)

    def test_javascript_trace_matches_python_for_all_keys(self):
        script = """
          import assert from 'node:assert/strict';
          import { decryptBlock, generateKeys, isBits } from './src/utils/sdes.js';
          assert.equal(isBits('10111101\\n', 8), false);
          assert.throws(() => generateKeys('101000001x'));
          assert.throws(() => decryptBlock('1010000010', 'bad'));
          const results = [];
          for (let key = 0; key < 1024; key++) {
            for (const block of [0, 255, (key * 73) % 256]) {
              results.push(decryptBlock(key.toString(2).padStart(10, '0'), block.toString(2).padStart(8, '0')));
            }
          }
          process.stdout.write(JSON.stringify(results));
        """
        frontend = Path(__file__).resolve().parents[2] / 'frontend'
        completed = subprocess.run(['node', '--input-type=module', '-e', script], cwd=frontend,
                                   capture_output=True, text=True, check=True, timeout=30)
        javascript = iter(json.loads(completed.stdout))
        for key in range(1024):
            for block in (0, 255, (key * 73) % 256):
                self.assertEqual(next(javascript), decrypt_block(format(key, '010b'), format(block, '08b')))


class SDESRouteTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        app.config['TESTING'] = True
        app.register_blueprint(lab3_bp)
        self.client = app.test_client()
        self.solution = {
            'key': '1010000010', 'ciphertext': '10111101', 'user_k1': '10100100',
            'user_k2': '01000011', 'user_ip': '01111110', 'user_plaintext': '10001001',
        }

    def verify(self, data):
        return self.client.post('/api/lab3/verify-sdes', json=data)

    def test_required_solution_success(self):
        response = self.verify(self.solution)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {
            'success': True, 'message': 'DECRYPTION SUCCESSFUL!', 'reward': 750,
            'flag': 'FLAG{feistel_sdes_bits_mastered}', 'decrypted_text': '10001001',
        })

    def test_round_values_optional_but_verified_when_present(self):
        data = {**self.solution, 'user_round1': '01101110', 'user_sw': '11100110', 'user_round2': '00010110'}
        self.assertEqual(self.verify(data).status_code, 200)
        for field, step in (('user_round1', '4'), ('user_sw', '5'), ('user_round2', '6')):
            with self.subTest(field=field):
                response = self.verify({**data, field: '00000000'})
                self.assertEqual(response.status_code, 422)
                self.assertIn(f'step {step}', response.json['error'])

    def test_each_required_answer_checked(self):
        for field, step in (('user_k1', '1'), ('user_k2', '2'), ('user_ip', '3'), ('user_plaintext', '7')):
            with self.subTest(field=field):
                response = self.verify({**self.solution, field: '00000000'})
                self.assertEqual(response.status_code, 422)
                self.assertFalse(response.json['success'])
                self.assertIn(f'step {step}', response.json['error'])
                self.assertNotIn('flag', response.json)
                self.assertNotIn('reward', response.json)

    def test_first_mismatch_reported_in_calculation_order(self):
        response = self.verify({**self.solution, 'user_k1': '00000000', 'user_k2': '00000000'})
        self.assertIn('step 1', response.json['error'])

    def test_missing_and_invalid_fields(self):
        for field in self.solution:
            data = self.solution.copy()
            del data[field]
            with self.subTest(missing=field):
                self.assertEqual(self.verify(data).status_code, 400)
            for value in (None, [], 0, '', '0000', '0000000x', '00000000\n'):
                with self.subTest(field=field, value=value):
                    self.assertEqual(self.verify({**self.solution, field: value}).status_code, 400)
        self.assertEqual(self.verify({**self.solution, 'user_round1': None}).status_code, 400)

    def test_invalid_json_bodies(self):
        for body in ([], '', 42, None):
            with self.subTest(body=body):
                self.assertEqual(self.verify(body).status_code, 400)
        response = self.client.post('/api/lab3/verify-sdes', data='{', content_type='application/json')
        self.assertEqual(response.status_code, 400)

    def test_custom_target_is_recomputed(self):
        key, plaintext = 3, 65
        ciphertext = reference_encrypt(plaintext, key)
        trace = decrypt_block(format(key, '010b'), format(ciphertext, '08b'))
        response = self.verify({
            'key': format(key, '010b'), 'ciphertext': format(ciphertext, '08b'),
            'user_k1': trace['key_schedule']['k1'], 'user_k2': trace['key_schedule']['k2'],
            'user_ip': trace['ip'], 'user_plaintext': format(plaintext, '08b'),
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['decrypted_text'], '01000001')

    def test_real_app_registers_lab3_without_touching_database(self):
        with patch('auth.init_db'), patch('lab1_routes.init_lab1_db'), patch('crypto_logic.lab4_dh.init_lab4_db'):
            from app import app
        self.assertEqual(app.test_client().post('/api/lab3/verify-sdes', json=self.solution).status_code, 200)


if __name__ == '__main__':
    unittest.main()
