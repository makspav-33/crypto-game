# Contract 4 · Operation Phantom Relay

Open Contract #4 in the marketplace after signing in. Each player investigates a recorded MITM incident at Mallory’s relay. The workspace uses a small classroom DH group and two immutable AES-GCM exhibits. The balance shown in the game is updated after the first verified delivery.

## Play

1. Capture each public-key packet, compare the sender and receiver logs, mark the value that arrived, and trace it to its destination.
2. Open the payment trace, capture Alice’s encrypted packet, and select the matching disclosed key to decrypt it.
3. Edit the reconstructed payment to change ACC-4821 to ACC-9007 while preserving the rest of the message.
4. Match the reconstruction to the archived outgoing ciphertext. Replay delivery and inspect Bob’s authenticated receipt. A damaged copy fails its authentication check.
5. Optionally repeat the handshake with a pairwise HMAC. Bob can verify the genuine public key and detect a substituted one using the original tag.

Wrong answers keep the current checkpoint. Returning to the contract resumes the last accepted action. Restart creates a fresh replay and retains previously earned credit. The Crypto Inspector exposes the current exhibit’s classroom parameters, IV, ciphertext and tag.

## Implementation

The browser opens captured packets with Web Crypto. Flask independently checks the selected session, recovered text, reconstructed payment and delivered bytes. The original and altered exhibits were encrypted separately and use different keys and IVs. The game reads their recorded re-encryption and delivery from the evidence. Keys in this classroom group are intentionally small.

The optional handshake uses a separate random 256-bit authentication key for each replay. HMAC-SHA-256 covers the replay identifier, sender, recipient, group and public value. The authentication key stays on the server.

Both API routes require the game’s bearer token. `POST /api/lab4/session` creates or resumes the current user’s case. `POST /api/lab4/action` accepts one action for that user’s current run identifier and revision. The server checks transitions and returns the next checkpoint. Out-of-order actions and invalid evidence leave the stored state intact. An outdated revision returns HTTP 409 so the browser can reload.

SQLite records each player’s checkpoint in `lab4_runs`. The verified delivery, completion record and wallet update share a write transaction. A Contract #4-specific unique index on `completed_contracts` limits the payout to one per player.

## Run and verify

Install `backend/requirements.txt` into the Python environment. Start the existing Flask app and Vite frontend. The browser requires localhost or HTTPS for Web Crypto.

From `backend`, run `python -B -m unittest discover -s tests -v`. From `frontend`, run `npm ci`, `npm run test:dh`, `npm run lint` and `npm run build`. Install the existing parent package dependencies in `my-app` as well for the shared Axios client.
