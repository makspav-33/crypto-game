"""Contract #4: bounded, deterministic Diffie-Hellman MITM verification."""

from functools import lru_cache
from math import isqrt

from flask import Blueprint, jsonify, request

lab4_bp = Blueprint('lab4', __name__, url_prefix='/api/lab4')
MAX_PARAMETER = 2_147_483_647
MISMATCH_ERROR = 'Key mismatch detected. Check modular exponentiation computations for K1 or K2.'


@lru_cache(maxsize=128)
def is_prime(value):
    if value < 2:
        return False
    if value % 2 == 0:
        return value == 2
    return all(value % divisor for divisor in range(3, isqrt(value) + 1, 2))


def require_integer(data, field, minimum, maximum):
    value = data.get(field)
    # bool is an int subclass in Python; it is not a DH parameter.
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError(f'{field} must be an integer between {minimum} and {maximum}.')
    return value


def simulate_mitm(p, g, alice_public_A, bob_public_B, attacker_private_e):
    """Use modular exponentiation, never construct the unbounded power g**e."""
    parameters = locals().copy()
    require_integer(parameters, 'p', 5, MAX_PARAMETER)
    if not is_prime(p):
        raise ValueError('p must be prime.')
    require_integer(parameters, 'g', 2, p - 2)
    require_integer(parameters, 'alice_public_A', 1, p - 1)
    require_integer(parameters, 'bob_public_B', 1, p - 1)
    require_integer(parameters, 'attacker_private_e', 1, p - 2)
    spoofed = pow(g, attacker_private_e, p)
    return {
        'a2': spoofed,
        'b1': spoofed,
        'k1': pow(alice_public_A, attacker_private_e, p),
        'k2': pow(bob_public_B, attacker_private_e, p),
    }


@lab4_bp.post('/mitm-simulate')
def mitm_simulate():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(success=False, error='Expected a JSON object.'), 400
    fields = ('p', 'g', 'alice_public_A', 'bob_public_B', 'attacker_private_e')
    try:
        computed = simulate_mitm(*(data.get(field) for field in fields))
        k1 = require_integer(data, 'submitted_k1', 1, data['p'] - 1)
        k2 = require_integer(data, 'submitted_k2', 1, data['p'] - 1)
    except ValueError as error:
        return jsonify(success=False, error=str(error)), 400

    if k1 != computed['k1'] or k2 != computed['k2']:
        return jsonify(success=False, error=MISMATCH_ERROR), 422

    return jsonify(
        success=True,
        message='MITM INTERCEPTION SUCCESSFUL! Channel fully compromised.',
        reward=1000,
        flag='FLAG{dh_mitm_channel_pwned_2026}',
        intercepted_keys={'k1': computed['k1'], 'k2': computed['k2']},
    )
