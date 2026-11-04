import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MISSION, parseInteger, deriveSession, modPowTrace, generatePrivateKey,
  captureMessage, relayMessage, sendDirectMessage, toHex } from '../utils/dh';
import './Lab4DH.css';

const INITIAL_MESSAGE = 'Transfer $1000 to the verified contractor. Channel status: trusted.';

function Network({ intercept, session }) {
  return <div className={`dh-network ${intercept ? 'dh-intercepting' : ''}`}>
    <svg viewBox="0 0 900 250" role="img" aria-labelledby="dh-network-title dh-network-description">
      <title id="dh-network-title">{intercept ? 'Man-in-the-middle exchange' : 'Legitimate Diffie-Hellman exchange'}</title>
      <desc id="dh-network-description">{intercept
        ? 'The direct link is blocked. Alice and Bob each exchange substituted public keys with Mallory.'
        : 'Alice sends public key A to Bob. Bob sends public key B to Alice.'}</desc>
      <defs><marker id="dh-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" /></marker></defs>
      {!intercept ? <>
        <path className="dh-link" d="M 200 96 H 700" markerEnd="url(#dh-arrow)" />
        <path className="dh-link" d="M 700 154 H 200" markerEnd="url(#dh-arrow)" />
        <text x="450" y="78" textAnchor="middle">A = 8 → Bob</text>
        <text x="450" y="184" textAnchor="middle">Alice ← B = 19</text>
      </> : <>
        <path className="dh-blocked" d="M 200 55 H 700" />
        <text x="450" y="40" className="dh-alert-text" textAnchor="middle">DIRECT EXCHANGE SUPPRESSED</text>
        <path className="dh-link dh-hostile" d="M 200 101 H 340" markerEnd="url(#dh-arrow)" />
        <path className="dh-link dh-hostile" d="M 340 153 H 200" markerEnd="url(#dh-arrow)" />
        <path className="dh-link dh-hostile" d="M 560 101 H 700" markerEnd="url(#dh-arrow)" />
        <path className="dh-link dh-hostile" d="M 700 153 H 560" markerEnd="url(#dh-arrow)" />
        <text x="270" y="87" textAnchor="middle">A = 8</text>
        <text x="270" y="180" textAnchor="middle">B₁ = {session?.b1 ?? '?'}</text>
        <text x="630" y="87" textAnchor="middle">A₂ = {session?.a2 ?? '?'}</text>
        <text x="630" y="180" textAnchor="middle">B = 19</text>
        <rect className="dh-mallory" x="340" y="73" width="220" height="105" rx="5" />
        <text x="450" y="104" textAnchor="middle" className="dh-alert-text">MALLORY</text>
        <text x="450" y="126" textAnchor="middle">HackNet Interceptor Node</text>
        <text x="450" y="151" textAnchor="middle">K₁ {session?.k1 ?? '?'} · K₂ {session?.k2 ?? '?'}</text>
      </>}
      <rect className="dh-endpoint" x="20" y="73" width="180" height="105" rx="5" />
      <rect className="dh-endpoint" x="700" y="73" width="180" height="105" rx="5" />
      <text x="110" y="110" textAnchor="middle" className="dh-node-name">ALICE</text>
      <text x="110" y="141" textAnchor="middle">Public A = 8</text>
      <text x="790" y="110" textAnchor="middle" className="dh-node-name">BOB</text>
      <text x="790" y="141" textAnchor="middle">Public B = 19</text>
      <text x="450" y="226" textAnchor="middle">{intercept ? 'Two separate sessions — Mallory holds both keys' : 'One shared session — no key substitution'}</text>
    </svg>
  </div>;
}

function PowerInspector({ label, base, exponent, modulus, trace }) {
  return <details className="dh-calculation">
    <summary>{label}: {base}<sup>{exponent}</sup> mod {modulus} = <strong>{trace.value}</strong></summary>
    <p className="dh-muted">Square-and-multiply: multiply on odd exponent bits, square the factor, then halve the exponent. All arithmetic is reduced modulo {modulus}.</p>
    <div className="dh-table-scroll"><table>
      <caption>{label} modular exponentiation trace</caption>
      <thead><tr><th>Exponent</th><th>Factor</th><th>Accumulator</th><th>Action</th><th>Result</th></tr></thead>
      <tbody>{trace.steps.map((step, index) => <tr key={index}><td>{step.remaining}</td><td>{step.factor}</td><td>{step.before}</td>
        <td>{step.multiply ? `× ${step.factor} mod ${modulus}` : 'Keep'}</td><td>{step.result}</td></tr>)}</tbody>
    </table></div>
  </details>;
}

function Packet({ label, packet }) {
  return <div className="dh-packet"><h3>{label}</h3>
    <span className="dh-muted">AES-GCM IV (hex)</span><code>{toHex(packet.iv)}</code>
    <span className="dh-muted">Ciphertext + authentication tag (hex)</span><code>{toHex(packet.ciphertext)}</code>
  </div>;
}

export default function Lab4DH({ onBack }) {
  const [privateE, setPrivateE] = useState('6');
  const [intercept, setIntercept] = useState(false);
  const [k1, setK1] = useState('');
  const [k2, setK2] = useState('');
  const [aliceMessage, setAliceMessage] = useState(INITIAL_MESSAGE);
  const [draft, setDraft] = useState('');
  const [capture, setCapture] = useState(null);
  const [preview, setPreview] = useState(null);
  const [delivered, setDelivered] = useState(null);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [relayBusy, setRelayBusy] = useState(false);
  const [channelVersion, setChannelVersion] = useState(0);
  const [cryptoError, setCryptoError] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(null);
  const e = parseInteger(privateE, 1, MISSION.p - 2);
  const session = useMemo(() => e === null ? null : deriveSession(e), [e]);
  const powers = useMemo(() => e === null ? null : {
    spoof: modPowTrace(MISSION.g, e, MISSION.p),
    k1: modPowTrace(MISSION.alice_public_A, e, MISSION.p),
    k2: modPowTrace(MISSION.bob_public_B, e, MISSION.p),
  }, [e]);

  useEffect(() => () => {
    const controller = request.current; request.current = null; controller?.abort();
  }, []);

  // Cleanup ignores stale crypto promises after a configuration change or navigation.
  useEffect(() => {
    let active = true;
    setCapture(null); setPreview(null); setDelivered(null); setDraft(''); setCryptoError('');
    setRelayBusy(false);
    if (!intercept || !session) { setCaptureBusy(false); return () => { active = false; }; }
    setCaptureBusy(true);
    captureMessage(session, aliceMessage).then((value) => {
      if (active) { setCapture(value); setDraft(value.decrypted); }
    }).catch((err) => { if (active) setCryptoError(err.message); })
      .finally(() => { if (active) setCaptureBusy(false); });
    return () => { active = false; };
  }, [intercept, session, aliceMessage, channelVersion]);

  useEffect(() => {
    let active = true;
    setPreview(null); setDelivered(null);
    if (!intercept || !session || !capture) { setRelayBusy(false); return () => { active = false; }; }
    setRelayBusy(true); setCryptoError('');
    relayMessage(session, draft).then((value) => { if (active) setPreview(value); })
      .catch((err) => { if (active) setCryptoError(err.message); })
      .finally(() => { if (active) setRelayBusy(false); });
    return () => { active = false; };
  }, [intercept, session, capture, draft]);

  const clearVerdict = () => { setResult(null); setError(''); };
  const resetChannel = () => { setChannelVersion((value) => value + 1); setCapture(null); setPreview(null); setDelivered(null); setCryptoError(''); clearVerdict(); };
  const generate = () => {
    try { setPrivateE(String(generatePrivateKey())); setK1(''); setK2(''); resetChannel(); }
    catch (err) { setCryptoError(err.message); }
  };

  const execute = async (event) => {
    event.preventDefault();
    const first = parseInteger(k1, 1, MISSION.p - 1), second = parseInteger(k2, 1, MISSION.p - 1);
    if (busy || !intercept || !session || first === null || second === null) return;
    setBusy(true); clearVerdict();
    const controller = new AbortController(); request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('/api/lab4/mitm-simulate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ ...MISSION, attacker_private_e: e, submitted_k1: first, submitted_k2: second }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || `Verification failed (HTTP ${response.status}).`);
      if (request.current === controller) setResult(data);
    } catch (err) {
      if (request.current === controller) setError(err.name === 'AbortError' ? 'Request timed out. Please try again.' : err.message || 'Unable to reach the server.');
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };

  return <main className="lab4-dh" lang="en" aria-busy={busy}>
    {onBack && <button type="button" className="btn-cyber" onClick={onBack}>← Marketplace</button>}
    <section className="dh-panel">
      <p className="dh-caption">CONTRACT #4 // DIFFIE-HELLMAN MITM // REWARD: $1,000</p>
      <h1>Diffie-Hellman &amp; MITM Interceptor</h1>
      <p>Replace unauthenticated public keys, derive two session keys, and relay an edited message between simulated endpoints.</p>
      <dl className="dh-parameters">{Object.entries({ 'Prime p': MISSION.p, 'Base g': MISSION.g, 'Alice public A': MISSION.alice_public_A, 'Bob public B': MISSION.bob_public_B })
        .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <div className="dh-controls">
        <label htmlFor="dh-private">Attacker private key e
          <input id="dh-private" value={privateE} disabled={busy} inputMode="numeric" maxLength={2} autoComplete="off" spellCheck={false}
            aria-invalid={e === null} aria-describedby="dh-private-help" onChange={(event) => { setPrivateE(event.target.value); setK1(''); setK2(''); resetChannel(); }} />
          <small id="dh-private-help" className={e === null ? 'dh-invalid' : 'dh-muted'}>Integer from 1 to 21.</small>
        </label>
        <button type="button" className="btn-cyber btn-cyber-cyan" disabled={busy} onClick={generate}>Generate Private Key</button>
        <button type="button" role="switch" aria-checked={intercept} className={`btn-cyber ${intercept ? 'btn-cyber-danger' : 'btn-cyber-cyan'}`} disabled={busy}
          onClick={() => { setIntercept((value) => !value); resetChannel(); }}>{intercept ? 'INTERCEPT MODE: ON' : 'INTERCEPT MODE: OFF'}</button>
      </div>
    </section>

    <section className="dh-panel">
      <h2>{intercept ? 'Public Key Substitution' : 'Legitimate Exchange'}</h2>
      <Network intercept={intercept} session={session} />
      {!intercept ? <p>Alice and Bob exchange A and B directly, deriving the same key: Bᵃ mod p = Aᵇ mod p = 2.</p> : <p className="dh-invalid">Mallory suppresses the original exchange and substitutes A₂ toward Bob and B₁ toward Alice.</p>}
      {intercept && powers && <>
        <PowerInspector label="Spoofed A₂ = B₁" base={MISSION.g} exponent={e} modulus={MISSION.p} trace={powers.spoof} />
        <div className="dh-columns">
          <PowerInspector label="K₁ = Aᵉ mod p (Alice ↔ Mallory)" base={MISSION.alice_public_A} exponent={e} modulus={MISSION.p} trace={powers.k1} />
          <PowerInspector label="K₂ = Bᵉ mod p (Mallory ↔ Bob)" base={MISSION.bob_public_B} exponent={e} modulus={MISSION.p} trace={powers.k2} />
        </div>
        <p className="dh-muted">Endpoint check: Alice derives (B₁)ᵃ mod p = {session.alice_key}; Bob derives (A₂)ᵇ mod p = {session.bob_key}. These match Mallory's K₁ and K₂.</p>
        {session.a2 === MISSION.alice_public_A && <p className="dh-muted">With this exponent, A₂ equals Alice's A numerically. B₁ still replaces Bob's B, and Mallory knows both session keys.</p>}
      </>}
    </section>

    <section className="dh-panel">
      <h2>Live Encrypted Message Interceptor</h2>
      <p className="dh-muted">Local training channel: tiny DH parameters, SHA-256 key derivation, and AES-GCM with a fresh IV for each message.</p>
      <label htmlFor="dh-alice-message">Alice's outgoing plaintext (simulated sender)
        <textarea id="dh-alice-message" value={aliceMessage} maxLength={2000} disabled={busy} spellCheck={false}
          onChange={(event) => { setAliceMessage(event.target.value); setCapture(null); setPreview(null); setDelivered(null); }} />
      </label>
      {!intercept ? <DirectChannel message={aliceMessage} /> : !session ? <p className="dh-invalid">Enter a valid private key to capture traffic.</p> : <>
        {captureBusy && <p role="status">Capturing Alice's encrypted packet…</p>}
        {capture && <>
          <Packet label={`Alice → Mallory // encrypted with K₁ = ${session.k1}`} packet={capture.packet} />
          <div className="dh-plaintext"><h3>Decrypted with Mallory's K₁</h3><pre>{capture.decrypted || '(empty message)'}</pre></div>
          <label htmlFor="dh-modified">Modify plaintext before forwarding
            <textarea id="dh-modified" value={draft} maxLength={2000} disabled={busy} spellCheck={false}
              onChange={(event) => { setDraft(event.target.value); setPreview(null); setDelivered(null); }} />
          </label>
        </>}
        {relayBusy && <p role="status">Re-encrypting edited plaintext with K₂…</p>}
        {preview && <Packet label={`Mallory → Bob // re-encrypted with K₂ = ${session.k2}`} packet={preview.packet} />}
        <button type="button" className="btn-cyber" disabled={busy || !preview || relayBusy} onClick={() => setDelivered(preview)}>Forward to Bob</button>
        {delivered && <div className="dh-plaintext" role="status"><h3>Bob received and decrypted with K₂</h3><pre>{delivered.bobReceived || '(empty message)'}</pre></div>}
      </>}
      {cryptoError && <p className="dh-invalid" role="alert">{cryptoError}</p>}
    </section>

    <section className="dh-panel">
      <h2>Submit Intercepted Session Keys</h2>
      <p className="dh-muted">Enter your calculated K₁ and K₂. The server independently checks modular exponentiation.</p>
      <form className="dh-stack" onSubmit={execute}>
        <div className="dh-columns">{[['dh-k1', 'K₁ — shared with Alice', k1, setK1], ['dh-k2', 'K₂ — shared with Bob', k2, setK2]].map(([id, label, value, setter]) => <label key={id} htmlFor={id}>{label}
          <input id={id} value={value} required pattern="[0-9]+" inputMode="numeric" maxLength={2} disabled={busy} placeholder="1–22" autoComplete="off"
            aria-invalid={Boolean(value && parseInteger(value, 1, MISSION.p - 1) === null)} onChange={(event) => { setter(event.target.value); clearVerdict(); }} />
        </label>)}</div>
        <button type="submit" className="btn-cyber" disabled={busy || !intercept || !session || parseInteger(k1, 1, 22) === null || parseInteger(k2, 1, 22) === null}>
          {busy ? 'Verifying…' : 'Execute MITM Exploit (POST /api/lab4/mitm-simulate)'}
        </button>
        {!intercept && <p className="dh-muted">Enable Intercept Mode to execute the exploit.</p>}
      </form>
    </section>
    <section className={`dh-panel dh-terminal ${result ? 'dh-success' : error ? 'dh-error' : ''}`} aria-live="polite" aria-atomic="true">
      <h2>Contract Terminal</h2>
      {busy ? <p>VERIFYING INTERCEPTED KEYS…</p> : error ? <p role="alert">VERIFICATION FAILED // {error}</p> : result ? <>
        <h3>{result.message}</h3><p>QUEST STATE: COMPLETED // PAYOUT: <strong>${result.reward.toLocaleString('en-US')}</strong></p>
        <p>Verified K₁: {result.intercepted_keys.k1} // K₂: {result.intercepted_keys.k2}</p><code>{result.flag}</code>
      </> : <p className="dh-muted">QUEST STATE: {intercept ? 'INTERCEPTING' : 'OBSERVING'} // Awaiting verified session keys.</p>}
    </section>
  </main>;
}

function DirectChannel({ message }) {
  const [value, setValue] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true; setValue(null); setError('');
    sendDirectMessage(message).then((data) => { if (active) setValue(data); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [message]);
  return <div className="dh-stack">
    <p className="dh-muted">Direct delivery: Mallory does not participate in key exchange. Enable interception to substitute keys and edit the message.</p>
    {error ? <p role="alert" className="dh-invalid">{error}</p> : value ? <>
      <Packet label="Alice → Bob // direct encrypted packet" packet={value.packet} />
      <div className="dh-plaintext"><h3>Bob's endpoint — decrypted message</h3><pre>{value.bobReceived || '(empty message)'}</pre></div>
    </> : <p role="status">Encrypting direct message…</p>}
  </div>;
}
