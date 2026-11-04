# Contract #4: Diffie-Hellman & MITM Interceptor

## Files and registration

- `backend/crypto_logic/lab4_dh.py`: parameter validation, primality check, modular exponentiation and verification blueprint.
- `frontend/src/pages/Lab4DH.jsx`: English interface with animated SVG network, mode toggle, calculation traces, editable message relay and verification terminal.
- `frontend/src/pages/Lab4DH.css`: responsive terminal styling, keyboard focus indicators and reduced-motion support.
- `frontend/src/utils/dh.js`: BigInt modular exponentiation and browser Web Crypto message handling.

Already registered in `backend/app.py`:

```python
from crypto_logic.lab4_dh import lab4_bp

app.register_blueprint(lab4_bp)
```

`App.jsx` and the marketplace now open Contract #4. Its cyan border and button dimensions match the other available contracts.

## Run

No new pip or npm dependencies are needed. Use the existing Python 3.10+ environment and frontend installation.

From `my-app/backend` in PowerShell:

```powershell
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe app.py
```

From `my-app/frontend`, in another terminal:

```powershell
npm install
npm run dev
```

Open `http://localhost:5173`, sign in, and select **OPEN CONTRACT #4 // $1,000**. Web Crypto needs localhost or HTTPS. The existing Vite proxy forwards `/api` requests to Flask.

## Mission walkthrough

The public parameters are `p = 23`, `g = 5`, `A = 8`, `B = 19`. Alice and Bob are local simulated endpoints with private exponents `a = 6` and `b = 15`. The server does not require their private exponents.

1. With interception off, the diagram shows the direct A/B exchange. The local message simulator encrypts Alice's text and decrypts it at Bob's endpoint with the independently derived shared key, 2.
2. Enable **INTERCEPT MODE**. The direct exchange is suppressed and the diagram routes both sides through Mallory.
3. Choose an exponent `e` from 1 to 21, or use **Generate Private Key**. Expand calculation inspectors to trace square-and-multiply.
4. Alice's encrypted packet appears in hexadecimal, followed by the text decrypted using Mallory's K1. Edit it in the modification terminal. A new packet is encrypted with K2 in the live preview.
5. Select **Forward to Bob** to display the edited message successfully decrypted at Bob's endpoint.
6. Enter K1 and K2 and execute the exploit. Wrong answers produce the server's mismatch error. Correct answers display the quest completion, $1,000 reward and flag.

For `e = 6`:

```text
A2 = B1 = 5^6 mod 23 = 8
K1 = 8^6 mod 23 = 13
K2 = 19^6 mod 23 = 2
Alice derives 8^6 mod 23 = 13
Bob derives 8^15 mod 23 = 2
```

Here A2 happens to equal Alice's original A. The UI explains this coincidence; B1 still replaces Bob's public value, and Mallory knows both session keys.

The message demonstration uses real AES-GCM encryption with separate Alice/Mallory and Mallory/Bob session keys. SHA-256 maps each classroom DH secret to a 256-bit AES key, and every encryption uses a fresh random 96-bit IV. Tiny DH secrets remain enumerable; this is a local educational channel. See the [Web Crypto encryption API](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/encrypt).

## API

`POST /api/lab4/mitm-simulate`, with JSON:

```json
{
  "p": 23,
  "g": 5,
  "alice_public_A": 8,
  "bob_public_B": 19,
  "attacker_private_e": 6,
  "submitted_k1": 13,
  "submitted_k2": 2
}
```

Success (**200**):

```json
{
  "success": true,
  "message": "MITM INTERCEPTION SUCCESSFUL! Channel fully compromised.",
  "reward": 1000,
  "flag": "FLAG{dh_mitm_channel_pwned_2026}",
  "intercepted_keys": { "k1": 13, "k2": 2 }
}
```

Incorrect keys (**422**):

```json
{
  "success": false,
  "error": "Key mismatch detected. Check modular exponentiation computations for K1 or K2."
}
```

Invalid input returns **400**. Every field must be a JSON integer: booleans, strings, floats, nulls and missing values are rejected. Bounds keep computation predictable:

| Field | Accepted range |
| --- | --- |
| `p` | Prime from 5 through 2,147,483,647 |
| `g` | 2 through p − 2 |
| `alice_public_A`, `bob_public_B` | 1 through p − 1 |
| `attacker_private_e` | 1 through p − 2 |
| `submitted_k1`, `submitted_k2` | 1 through p − 1 |

The API accepts custom valid parameters; the UI uses the fixed mission above. The backend computes `pow(base, exponent, modulus)` and the frontend uses BigInt, preserving modular arithmetic accuracy. The route checks session-key calculations; message encryption and delivery happen locally in the browser.

Like Contracts #2 and #3, the reward is returned and displayed as contract feedback. This endpoint does not credit the SQLite account balance.

## Verification

From `my-app/backend`:

```powershell
.\venv\Scripts\python.exe -B -m unittest discover -s tests -v
```

From `my-app/frontend`:

```powershell
npm run test:dh
npm run build
```

Tests cover the supplied vector, endpoint DH identities, custom groups, parameter bounds, Python/JavaScript arithmetic parity up to the 31-bit bound, exact API responses, all 21 mission exponents, Unicode and empty messages, random IVs, wrong keys and authenticated ciphertext tampering. Flask integration tests mock database initialization.
