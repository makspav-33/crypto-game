"""Contract #2: an isolated JWT target with an intentionally guessable key."""

from datetime import datetime, timedelta, timezone

import jwt
from flask import Blueprint, current_app, jsonify, request

lab2_bp = Blueprint('lab2', __name__, url_prefix='/api/lab2')
DEFAULT_SECRET = 'FirstnameLastname'
SIGNATURE_ERROR = 'Invalid signature! Token modified without proper key'


def target_secret():
    return current_app.config.get('LAB2_JWT_SECRET', DEFAULT_SECRET)


@lab2_bp.get('/get-target-token')
def get_target_token():
    token = jwt.encode(
        {
            'user_id': 102,
            'username': 'guest_operator',
            'role': 'user',
            'exp': datetime.now(timezone.utc) + timedelta(hours=1),
        },
        target_secret(),
        algorithm='HS256',
        headers={'alg': 'HS256', 'typ': 'JWT'},
    )
    response = jsonify({'token': token})
    response.headers['Cache-Control'] = 'no-store'
    return response


@lab2_bp.post('/admin-vault')
def admin_vault():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({'error': 'Expected a JSON object with a token string'}), 400
    token = data.get('token')
    if not isinstance(token, str) or not token.strip():
        return jsonify({'error': 'A non-empty token string is required'}), 400

    try:
        # The allowlist is fixed server-side. PyJWT verifies the signature before claims.
        payload = jwt.decode(
            token,
            target_secret(),
            algorithms=['HS256'],
            options={'require': ['exp']},
        )
    except jwt.ExpiredSignatureError:
        return jsonify({'error': 'Token expired'}), 401
    except jwt.InvalidSignatureError:
        return jsonify({'error': SIGNATURE_ERROR}), 401
    except (jwt.InvalidTokenError, TypeError, ValueError, OverflowError):
        return jsonify({'error': 'Invalid token'}), 401

    if payload.get('role') != 'admin':
        return jsonify({'error': 'Access denied. Required role: admin'}), 403

    return jsonify({
        'success': True,
        'message': 'ACCESS GRANTED! System intercepted.',
        'reward': 500,
        'flag': 'FLAG{jwt_master_key_cracked}',
    }), 200
