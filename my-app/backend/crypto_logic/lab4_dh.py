"""Server-validated classroom DH exchange and simulated payment delivery."""

import hashlib
import hmac
import json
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
P, G = 23, 5
ALICE_PUBLIC, BOB_PUBLIC = pow(G, 6, P), pow(G, 15, P)
PAYMENT = 'Please transfer $1,000 to account ACC-4821 to complete the payment.'
EDITED_PAYMENT = PAYMENT.replace('ACC-4821', 'ACC-9007')

# Each accepted action advances exactly one checkpoint.
FLOW = {
    'alice_wire': {'capture': 'alice_held'},
    'alice_held': {'send': 'to_bob'},
    'to_bob': {'continue': 'bob_wire'},
    'bob_wire': {'capture': 'bob_held'},
    'bob_held': {'send': 'to_alice'},
    'to_alice': {'establish': 'split'},
    'split': {'play': 'message_wire'},
    'message_wire': {'capture': 'message_held'},
    'message_held': {'decrypt': 'message_open'},
    'message_open': {'encrypt': 'packet_ready'},
    'packet_ready': {'deliver': 'complete', 'edit': 'message_open'},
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
        db.execute('BEGIN IMMEDIATE')
        db.execute("""CREATE TABLE IF NOT EXISTS lab4_runs (
            user_id INTEGER PRIMARY KEY REFERENCES users(id),
            run TEXT NOT NULL, revision INTEGER NOT NULL, stage TEXT NOT NULL,
            auth_key BLOB NOT NULL, original_tag BLOB NOT NULL, payout INTEGER NOT NULL,
            choices TEXT NOT NULL DEFAULT '{}', packet TEXT
        )""")
        if 'choices' not in {column['name'] for column in db.execute('PRAGMA table_info(lab4_runs)')}:
            db.execute("ALTER TABLE lab4_runs ADD COLUMN choices TEXT NOT NULL DEFAULT '{}'")
            db.execute('ALTER TABLE lab4_runs ADD COLUMN packet TEXT')
            migrate_recorded_runs(db)
        # Earlier reconstructions must explicitly select a session and encrypt their edit.
        db.execute("""UPDATE lab4_runs SET stage='message_open', packet=NULL, revision=revision+1
                      WHERE stage IN ('message_edited', 'message_matched')""")
        # A saved first delivery to Bob fits the sequence. An Alice-first save restarts phase one.
        for row in db.execute("SELECT user_id, choices FROM lab4_runs WHERE stage='exchange'").fetchall():
            choices = json.loads(row['choices'])
            stage = 'to_bob' if 'Bob' in choices else 'alice_wire'
            saved = {'Bob': choices['Bob']} if 'Bob' in choices else {}
            db.execute('UPDATE lab4_runs SET stage=?, choices=?, revision=revision+1 WHERE user_id=?',
                       (stage, json.dumps(saved), row['user_id']))
        db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS lab4_one_reward
                      ON completed_contracts(user_id) WHERE contract_id = 'lab4_phantom_relay'""")


def header(run, public):
    return f'HackNet/lab4/{run}/Alice/Bob/p={P}/g={G}/public={public}'.encode()


def new_run(db, user_id):
    run, auth_key = secrets.token_hex(16), secrets.token_bytes(32)
    tag = hmac.digest(auth_key, header(run, ALICE_PUBLIC), 'sha256')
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


def session_secrets(choices):
    return {'K1': pow(ALICE_PUBLIC, choices['Alice'], P), 'K2': pow(BOB_PUBLIC, choices['Bob'], P)}


def message_cipher(sessions, key):
    if not isinstance(key, str) or key not in sessions:
        raise ValueError('Select a session key.')
    # Session labels also separate AES keys when the tiny DH group yields equal secrets.
    material = f'HackNet/lab4/p={P}/g={G}/{key}/secret={sessions[key]}'.encode()
    return AESGCM(hashlib.sha256(material).digest())


def seal_record(text, sessions, key):
    iv = secrets.token_bytes(12)
    ciphertext = message_cipher(sessions, key).encrypt(iv, text.encode(), None)
    return {'iv': iv.hex(), 'ciphertext': ciphertext.hex()}


def open_record(packet, sessions, key):
    if not isinstance(packet, dict):
        raise ValueError('The packet is missing.')
    iv, ciphertext = packet.get('iv'), packet.get('ciphertext')
    if not (isinstance(iv, str) and len(iv) == 24 and isinstance(ciphertext, str)
            and 32 <= len(ciphertext) <= 512):
        raise ValueError('Incomplete encrypted packet. Encrypt the message again.')
    cipher = message_cipher(sessions, key)
    try:
        return cipher.decrypt(bytes.fromhex(iv), bytes.fromhex(ciphertext), None).decode()
    except (InvalidTag, ValueError) as error:
        raise ValueError('AES-GCM authentication failed. Check the session and packet integrity.') from error


def migrate_recorded_runs(db):
    # Keep the original exchange for checkpoints that already used those keys.
    for row in db.execute('SELECT user_id, stage FROM lab4_runs').fetchall():
        stage = row['stage']
        choices = {}
        packet = None
        if stage in ('alice_wire', 'alice_held', 'alice_marked', 'bob_wire', 'bob_held'):
            stage = 'alice_wire'
        else:
            choices = {'Alice': 7, 'Bob': 9}
            if stage == 'bob_marked':
                stage = 'split'
            elif stage in ('message_wire', 'message_held', 'message_open'):
                packet = seal_record(PAYMENT, session_secrets(choices), 'K1')
            elif stage != 'split':
                packet = seal_record(EDITED_PAYMENT, session_secrets(choices), 'K2')
        db.execute('UPDATE lab4_runs SET stage=?, choices=?, packet=?, revision=revision+1 WHERE user_id=?',
                   (stage, json.dumps(choices), json.dumps(packet) if packet else None, row['user_id']))


def snapshot(db, row):
    stage = row['stage']
    idx = STAGES.index(stage)
    state = {field: row[field] for field in ('run', 'stage', 'revision')}
    state['completion'] = {'reward': row['earned_reward']} if row['earned_reward'] is not None else None
    choices = json.loads(row['choices'])
    state['group'] = {'p': P, 'g': G}
    state['originals'] = {'Alice': ALICE_PUBLIC, 'Bob': BOB_PUBLIC}
    state['sent'] = {to: {'exponent': exponent, 'public': pow(G, exponent, P)}
                     for to, exponent in choices.items()}
    if idx >= STAGES.index('split'):
        state['sessions'] = session_secrets(choices)
    if row['packet']:
        state['packet'] = json.loads(row['packet'])
    if idx >= STAGES.index('message_open'):
        state['source'] = PAYMENT
    if stage == 'message_open' and row['packet'] is None:
        state['draft'] = EDITED_PAYMENT  # Only a previously validated edit can be reopened.
    if stage in POST_DELIVERY:
        state['received'] = open_record(state['packet'], state['sessions'], 'K2')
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


def accept_key(data, choices):
    to, exponent, public = data.get('to'), data.get('exponent'), data.get('public')
    if to not in ('Alice', 'Bob') or to in choices:
        raise ValueError('Choose a recipient still waiting for a key.')
    if type(exponent) is not int or not 1 <= exponent <= P - 2:
        raise ValueError(f'Choose a whole-number exponent from 1 to {P - 2}.')
    if type(public) is not int or public != pow(G, exponent, P):
        raise ValueError(f'Enter {G}^{exponent} mod {P} for this exponent.')
    if public == (BOB_PUBLIC if to == 'Alice' else ALICE_PUBLIC):
        raise ValueError('That is the original public key. Choose another exponent to substitute it.')
    if exponent in choices.values():
        raise ValueError('Choose a different exponent for the second session.')
    choices[to] = exponent


def verify_step(stage, data, row, choices, packet):
    if stage == 'message_held':
        plain = open_record(packet, session_secrets(choices), data.get('key'))
        if data.get('proof') != plain:
            raise ValueError('The recovered text does not match this authenticated capture.')
    elif stage == 'message_open':
        if data.get('key') != 'K2':
            raise ValueError('Bob cannot decrypt a payment encrypted with the Alice–Mallory session key. Select his session.')
        if data.get('text') != EDITED_PAYMENT:
            raise ValueError('Change only ACC-4821 to ACC-9007. Keep the amount and wording intact.')
    elif stage == 'packet_ready' and data['action'] == 'deliver':
        received = open_record(data.get('packet'), session_secrets(choices), 'K2')
        if received != EDITED_PAYMENT or data['packet'] != packet:
            raise ValueError('Bob’s receipt does not match the reconstructed payment.')
    elif stage == 'signed' and data['action'] == 'verify':
        public = data.get('public')
        if type(public) is not int or public not in (ALICE_PUBLIC, pow(G, choices['Bob'], P)):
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
            choices = json.loads(row['choices'])
            packet = json.loads(row['packet']) if row['packet'] else None
            try:
                notice = verify_step(stage, data, row, choices, packet)
                if action == 'send':
                    if data.get('to') != ('Bob' if stage == 'alice_held' else 'Alice'):
                        raise ValueError('Forward the intercepted packet to its intended recipient.')
                    accept_key(data, choices)
                elif action == 'play':
                    packet = seal_record(PAYMENT, session_secrets(choices), 'K1')
                elif action == 'edit':
                    packet = None
                elif action == 'encrypt':
                    packet = seal_record(data['text'], session_secrets(choices), 'K2')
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
            db.execute('''UPDATE lab4_runs SET stage=?, revision=revision+1, payout=?, choices=?, packet=?
                          WHERE user_id=?''', (next_stage, payout, json.dumps(choices),
                                               json.dumps(packet) if packet else None, uid))
        return jsonify(snapshot(db, read_run(db, uid)))
