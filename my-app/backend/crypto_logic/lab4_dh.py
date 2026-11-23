"""Server-validated replay of two sealed exhibits from a fictional incident."""

import hashlib
import hmac
import secrets
import sqlite3
from contextlib import closing

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from flask import Blueprint, abort, current_app, jsonify, request

from auth import get_db_connection, token_required

lab4_bp = Blueprint('lab4', __name__, url_prefix='/api/lab4')
CONTRACT = 'lab4_phantom_relay'
REWARD = 1000
# Disclosures from the recorded classroom exchange (p=23, g=5).
# Alice sent 8 and received 17. Bob sent 19 and received 11.
SECRETS = {'K1': pow(17, 6, 23), 'K2': pow(11, 15, 23)}
RECORDS = {
    'incoming': {
        'iv': '4f07e37565bd017b59fd0da3',
        'ciphertext': '8975ce4d086e416dbb0e6b6259aa8b72e193bb3b8cca46a8f1ca78b85e148d3398dc1df72e67e9bb260defdbcd09bcfbb7deb08eee25f82035d72cc8c86a3c20f49d18b4c1927b166a7571227ac3af5e37169a',
    },
    'outgoing': {
        'iv': 'd81fccc102997e3cddc3ab47',
        'ciphertext': 'e4a84193c855b8389e9b77e7969d50537d6a5a50474427037f6654dc39d5a668f5a16deed41db15200d1a4f380e23784d1994ed34de72a5ed6bf9b0c505edf60057635fa50c29b1d51feef10a827fd8fd8bf47',
    },
}

# Each accepted action advances exactly one checkpoint.
FLOW = {
    'alice_wire': {'capture': 'alice_held'},
    'alice_held': {'identify': 'alice_marked'},
    'alice_marked': {'trace': 'bob_wire'},
    'bob_wire': {'capture': 'bob_held'},
    'bob_held': {'identify': 'bob_marked'},
    'bob_marked': {'trace': 'split'},
    'split': {'play': 'message_wire'},
    'message_wire': {'capture': 'message_held'},
    'message_held': {'decrypt': 'message_open'},
    'message_open': {'reconstruct': 'message_edited'},
    'message_edited': {'match': 'message_matched'},
    'message_matched': {'deliver': 'complete'},
    # These are views of an already completed run, including legacy signed/blocked runs.
    'complete': {'defend': 'signed'},
    'signed': {'verify': 'blocked', 'finish': 'complete'},
    'blocked': {'finish': 'complete', 'defend': 'signed'},
}
POST_DELIVERY = ('complete', 'signed', 'blocked')
STAGES = tuple(FLOW)


@lab4_bp.errorhandler(sqlite3.Error)
def storage_failure(error):
    current_app.logger.exception('Contract 4 checkpoint storage failed')
    return jsonify(error='Could not confirm the saved checkpoint. Reload it before retrying.'), 503


@lab4_bp.errorhandler(503)
def missing_receipt(error):
    return jsonify(error=error.description), 503


def init_lab4_db():
    with closing(get_db_connection()) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS lab4_runs (
            user_id INTEGER PRIMARY KEY REFERENCES users(id),
            run TEXT NOT NULL, revision INTEGER NOT NULL, stage TEXT NOT NULL,
            auth_key BLOB NOT NULL, original_tag BLOB NOT NULL, payout INTEGER NOT NULL
        )""")
        db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS lab4_one_reward
                      ON completed_contracts(user_id) WHERE contract_id = 'lab4_phantom_relay'""")


def header(run, public):
    return f'HackNet/lab4/{run}/Alice/Bob/p=23/g=5/public={public}'.encode()


def new_run(db, user_id):
    run, auth_key = secrets.token_hex(16), secrets.token_bytes(32)
    tag = hmac.digest(auth_key, header(run, 8), 'sha256')
    db.execute("""INSERT OR REPLACE INTO lab4_runs
        (user_id, run, revision, stage, auth_key, original_tag, payout)
        VALUES (?, ?, 0, 'alice_wire', ?, ?, 0)""", (user_id, run, auth_key, tag))


def read_run(db, user_id):
    row = db.execute("""SELECT r.*, c.reward AS earned_reward FROM lab4_runs AS r
                        LEFT JOIN completed_contracts AS c ON c.user_id=r.user_id AND c.contract_id=?
                        WHERE r.user_id=?""", (CONTRACT, user_id)).fetchone()
    if row and row['stage'] in POST_DELIVERY and row['earned_reward'] is None:
        abort(503, description='The saved completion receipt is unavailable. Reload your checkpoint.')
    return row


def open_record(packet, key):
    if not isinstance(key, str) or key not in SECRETS:
        raise ValueError('Select a disclosed session key.')
    if not isinstance(packet, dict):
        raise ValueError('The packet is missing.')
    iv, ciphertext = packet.get('iv'), packet.get('ciphertext')
    if not (isinstance(iv, str) and len(iv) == 24 and isinstance(ciphertext, str)
            and 32 <= len(ciphertext) <= 512):
        raise ValueError('Incomplete packet. Select the intact capture.')
    raw = hashlib.sha256(f'HackNet/lab4/p=23/g=5/secret={SECRETS[key]}'.encode()).digest()
    try:
        return AESGCM(raw).decrypt(bytes.fromhex(iv), bytes.fromhex(ciphertext), None).decode()
    except (InvalidTag, ValueError) as error:
        raise ValueError('AES-GCM authentication failed. Check the session and packet integrity.') from error


def snapshot(db, row):
    stage = row['stage']
    idx = STAGES.index(stage)
    state = {field: row[field] for field in ('run', 'stage', 'revision')}
    state['completion'] = {'reward': row['earned_reward']} if row['earned_reward'] is not None else None
    if idx >= STAGES.index('split'):
        state['sessions'] = SECRETS
    if STAGES.index('message_wire') <= idx <= STAGES.index('message_open'):
        state['packet'] = RECORDS['incoming']
    if idx >= STAGES.index('message_open'):
        state['source'] = open_record(RECORDS['incoming'], 'K1')
    if idx >= STAGES.index('message_edited'):
        state['draft'] = open_record(RECORDS['outgoing'], 'K2')
        state['packet'] = RECORDS['outgoing']
    if stage in POST_DELIVERY:
        state['received'] = open_record(RECORDS['outgoing'], 'K2')
        state['payout'] = row['payout']
        state['balance'] = db.execute('SELECT balance FROM users WHERE id = ?', (row['user_id'],)).fetchone()[0]
    return state


@lab4_bp.post('/session')
@token_required
def resume(user):
    with closing(get_db_connection()) as db, db:
        db.execute('BEGIN IMMEDIATE')
        row = read_run(db, user['id'])
        if row is None:
            new_run(db, user['id'])
            row = read_run(db, user['id'])
        return jsonify(snapshot(db, row))


def verify_step(stage, data, row):
    if stage in ('alice_held', 'bob_held'):
        expected = 11 if stage == 'alice_held' else 17
        if type(data.get('public')) is not int or data['public'] != expected:
            raise ValueError('That value does not match the receiving endpoint’s log.')
    elif stage in ('message_held', 'message_edited'):
        record = 'incoming' if stage == 'message_held' else 'outgoing'
        plain = open_record(RECORDS[record], data.get('key'))
        if data.get('proof') != plain:
            raise ValueError('The recovered text does not match this authenticated capture.')
    elif stage == 'message_open':
        expected = open_record(RECORDS['incoming'], 'K1').replace('ACC-4821', 'ACC-9007')
        if data.get('text') != expected:
            raise ValueError('Change only ACC-4821 to ACC-9007. Keep the amount and wording intact.')
    elif stage == 'message_matched':
        packet = data.get('packet')
        received = open_record(packet, 'K2')
        if packet != RECORDS['outgoing'] or received != open_record(RECORDS['incoming'], 'K1').replace('ACC-4821', 'ACC-9007'):
            raise ValueError('Bob’s receipt does not match the reconstructed payment.')
    elif stage == 'signed' and data['action'] == 'verify':
        public = data.get('public')
        if type(public) is not int or public not in (8, 11):
            raise ValueError('Select a key from this handshake.')
        candidate = hmac.digest(row['auth_key'], header(row['run'], public), 'sha256')
        if hmac.compare_digest(row['original_tag'], candidate):
            return 'Tag verified. Alice’s original key is authentic. Try the recorded replacement.'
    return None


@lab4_bp.post('/action')
@token_required
def act(user):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error='Expected a JSON action.'), 400
    uid = user['id']
    with closing(get_db_connection()) as db, db:
        db.execute('BEGIN IMMEDIATE')
        row = read_run(db, uid)
        if (row is None or row['run'] != data.get('run') or type(data.get('revision')) is not int
                or row['revision'] != data['revision']):
            return jsonify(error='This replay has moved on. The latest checkpoint has been loaded.'), 409
        if data.get('action') == 'reset':
            new_run(db, uid)
        else:
            stage = row['stage']
            action = data.get('action')
            transitions = FLOW[stage]
            if not isinstance(action, str) or action not in transitions:
                return jsonify(error='Finish the current checkpoint first.'), 422
            next_stage = transitions[action]
            try:
                notice = verify_step(stage, data, row)
            except ValueError as error:
                return jsonify(error=str(error)), 422
            if notice:
                return jsonify(**snapshot(db, row), notice=notice)
            payout = row['payout']
            if action == 'deliver':
                inserted = db.execute("""INSERT INTO completed_contracts(user_id, contract_id, reward)
                    VALUES (?, ?, ?) ON CONFLICT DO NOTHING""", (uid, CONTRACT, REWARD)).rowcount
                payout = REWARD if inserted else 0
                if inserted:
                    db.execute('UPDATE users SET balance = balance + ? WHERE id = ?', (REWARD, uid))
            db.execute('UPDATE lab4_runs SET stage=?, revision=revision+1, payout=? WHERE user_id=?',
                       (next_stage, payout, uid))
        return jsonify(snapshot(db, read_run(db, uid)))
