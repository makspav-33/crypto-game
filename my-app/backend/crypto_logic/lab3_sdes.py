"""Standard two-round S-DES and Contract #3 verification.

All permutations use one-based positions. Bit strings preserve leading zeroes.
"""

import re

from flask import Blueprint, jsonify, request

P10 = (3, 5, 2, 7, 4, 10, 1, 9, 8, 6)
P8 = (6, 3, 7, 4, 8, 5, 10, 9)
IP = (2, 6, 3, 1, 4, 8, 5, 7)
EP = (4, 1, 2, 3, 2, 3, 4, 1)
P4 = (2, 4, 3, 1)
IP_INVERSE = (4, 1, 3, 5, 7, 2, 8, 6)
S0 = ((1, 0, 3, 2), (3, 2, 1, 0), (0, 2, 1, 3), (3, 1, 3, 2))
S1 = ((0, 1, 2, 3), (2, 0, 1, 3), (3, 0, 1, 0), (2, 1, 0, 3))

lab3_bp = Blueprint('lab3', __name__, url_prefix='/api/lab3')


def validate_bits(value, length, name):
    if not isinstance(value, str) or re.fullmatch(rf'[01]{{{length}}}', value) is None:
        raise ValueError(f'{name} must be exactly {length} binary digits (0 or 1).')
    return value


def permute(bits, positions):
    return ''.join(bits[position - 1] for position in positions)


def xor_bits(left, right):
    return ''.join('0' if a == b else '1' for a, b in zip(left, right, strict=True))


def rotate_halves(bits, amount):
    left, right = bits[:5], bits[5:]
    return left[amount:] + left[:amount] + right[amount:] + right[:amount]


def generate_keys(key):
    validate_bits(key, 10, 'key')
    p10 = permute(key, P10)
    ls1 = rotate_halves(p10, 1)
    ls2 = rotate_halves(ls1, 2)  # Cumulative: rotate the LS-1 result, not P10.
    return {'p10': p10, 'ls1': ls1, 'k1': permute(ls1, P8),
            'ls2': ls2, 'k2': permute(ls2, P8)}


def sbox_lookup(bits, matrix):
    row = int(bits[0] + bits[3], 2)
    column = int(bits[1:3], 2)
    value = matrix[row][column]
    return {'input': bits, 'row': row, 'column': column, 'value': value,
            'output': format(value, '02b')}


def round_function(block, round_key):
    left, right = block[:4], block[4:]
    expanded = permute(right, EP)
    mixed = xor_bits(expanded, round_key)
    s0 = sbox_lookup(mixed[:4], S0)
    s1 = sbox_lookup(mixed[4:], S1)
    combined = s0['output'] + s1['output']
    p4 = permute(combined, P4)
    new_left = xor_bits(left, p4)
    return {'input': block, 'left': left, 'right': right, 'key': round_key,
            'expanded': expanded, 'mixed': mixed, 's0': s0, 's1': s1,
            'combined': combined, 'p4': p4, 'new_left': new_left,
            'output': new_left + right}


def decrypt_block(key, ciphertext):
    """Return the complete decryption trace; rounds use K2 followed by K1."""
    validate_bits(ciphertext, 8, 'ciphertext')
    schedule = generate_keys(key)
    ip = permute(ciphertext, IP)
    round1 = round_function(ip, schedule['k2'])
    swapped = round1['output'][4:] + round1['output'][:4]
    round2 = round_function(swapped, schedule['k1'])
    return {'key_schedule': schedule, 'ip': ip, 'round1': round1, 'sw': swapped,
            'round2': round2, 'plaintext': permute(round2['output'], IP_INVERSE)}


@lab3_bp.post('/verify-sdes')
def verify_sdes():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(success=False, error='Expected a JSON object.'), 400
    try:
        validate_bits(data.get('key'), 10, 'key')
        validate_bits(data.get('ciphertext'), 8, 'ciphertext')
        required = ('user_k1', 'user_k2', 'user_ip', 'user_plaintext')
        optional = ('user_round1', 'user_sw', 'user_round2')
        for field in required + tuple(field for field in optional if field in data):
            validate_bits(data.get(field), 8, field)
    except ValueError as error:
        return jsonify(success=False, error=str(error)), 400

    trace = decrypt_block(data['key'], data['ciphertext'])
    checks = (
        ('user_k1', trace['key_schedule']['k1'], '1 (K1)'),
        ('user_k2', trace['key_schedule']['k2'], '2 (K2)'),
        ('user_ip', trace['ip'], '3 (IP)'),
        ('user_round1', trace['round1']['output'], '4 (Round 1 / K2)'),
        ('user_sw', trace['sw'], '5 (SW)'),
        ('user_round2', trace['round2']['output'], '6 (Round 2 / K1)'),
        ('user_plaintext', trace['plaintext'], '7 (IP^-1 / Plaintext)'),
    )
    for field, expected, step in checks:
        if field in data and data[field] != expected:
            return jsonify(success=False, error=f'Mismatch detected in calculation step {step}.'), 422

    return jsonify(success=True, message='DECRYPTION SUCCESSFUL!', reward=750,
                   flag='FLAG{feistel_sdes_bits_mastered}', decrypted_text=trace['plaintext'])
