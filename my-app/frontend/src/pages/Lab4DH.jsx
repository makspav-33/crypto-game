import React, { useEffect, useRef, useState } from 'react';
import api from '../utils/api';
import { decryptMessage, deriveMessageKey, relayPublicKey } from '../utils/dh';
import './Lab4DH.css';

const PHASES = ['Key exchange', 'Intercept', 'Reconstruct', 'Delivery'];
// The server owns transitions. These entries describe the currently visible exhibit.
const SCENE = {
  alice_wire: [0, 'Alice sends her public key', 'Intercept the original packet at Mallory.', 'left', '→'],
  alice_held: [0, 'Alice’s packet intercepted', 'Prepare a replacement for Bob.', 'left', '→'],
  to_bob: [0, 'Replacement forwarded to Bob', 'First substitution delivered. Continue when you are ready for Bob’s reply.', 'right', '→'],
  bob_wire: [0, 'Bob sends his public key', 'Intercept Bob’s original reply at Mallory.', 'right', '←'],
  bob_held: [0, 'Bob’s packet intercepted', 'Choose a different exponent for the replacement sent to Alice.', 'right', '←'],
  to_alice: [0, 'Replacement forwarded to Alice', 'Second substitution delivered. Both recipients have accepted their replacements.', 'left', '←'],
  split: [0, 'MITM ESTABLISHED', 'Both endpoints accepted a relay key. Open the payment trace.', 'both', '↔'],
  message_wire: [1, 'Encrypted payment in transit', 'Capture the sealed packet on Alice’s side of the relay.', 'left', '→'],
  message_held: [1, 'Captured packet', 'Select the session that can authenticate Alice’s ciphertext.', 'left', '→'],
  message_open: [2, 'Reconstruct the edit', 'Replace ACC-4821 with ACC-9007 and preserve the payment amount.', 'center', ''],
  packet_ready: [3, 'PACKET READY FOR DELIVERY', 'Your encrypted payment is waiting at Mallory. Forward it for Bob to authenticate.', 'right', ''],
  complete: [4, 'CONTRACT COMPLETED', 'Bob verified the AES-GCM tag, decrypted the payment, and received the modified account ACC-9007.', 'right', '→'],
  signed: [4, 'Authenticate the handshake', 'Test Alice’s original key or the key sent to Bob against Alice’s tag.', 'right', '→'],
  blocked: [4, 'DEFENSE COMPLETED', 'Handshake blocked. Bob detected the substituted public key before the session opened.', 'right', '×'],
};

function Station({ name, role, relay }) {
  return <div className={'pr-station' + (relay ? ' pr-relay' : '')}>
    <div className="pr-device" aria-hidden="true">{relay ? <div className="pr-rack"><i /><i /><i /></div> : <div className="pr-monitor">›_</div>}</div>
    <strong>{name}</strong><small>{role}</small>
  </div>;
}

function Network({ state, busy, onCapture }) {
  const { stage } = state;
  const [phase, title, , route, arrow] = SCENE[stage];
  const key = phase === 0 || ['signed', 'blocked'].includes(stage);
  const packet = key ? 'KEY' : phase === 2 ? 'TEXT' : 'ENC';
  const mov = stage.endsWith('_wire') || stage === 'complete';
  function lane(side) {
    const sender = stage.startsWith('alice') ? 'Alice' : 'Bob';
    const recipient = stage === 'to_bob' ? 'Bob' : 'Alice';
    const chip = phase !== 0 ? packet : stage.startsWith('to_') ? state.sent[recipient].public : state.originals[sender];
    const active = route === side || route === 'both';
    const cls = `pr-lane ${active ? 'pr-live' : ''} ${arrow === '←' ? 'pr-reverse' : ''}`;
    return <div className={cls}>
      <span className="pr-path" />
      {active && <span className="pr-dir" aria-hidden="true">{arrow}</span>}
      {active && route !== 'both' && <span className={`pr-chip-track ${stage === 'packet_ready' ? 'pr-prepared' : ''} ${phase === 0 ? (stage.endsWith('_held') ? 'pr-held' : 'pr-key-flight') : mov ? 'pr-motion' : ''} ${stage === 'complete' ? 'pr-arrived' : ''}`}>
        {stage.endsWith('_wire') ?
          <button className="pr-chip" disabled={busy} onClick={onCapture} aria-label="Capture packet on the trace">{chip}</button> :
          <span className="pr-chip">{stage === 'blocked' ? 'DROP' : chip}</span>}
      </span>}
      {state.sessions && !['signed', 'blocked'].includes(stage) && <small>{side === 'left' ? 'K₁' : 'K₂'}</small>}
    </div>;
  }
  return <section aria-label={'Recorded route. ' + title} className={`pr-scope pr-color-${key ? 'key' : phase < 3 ? 'enc' : 'edit'} ${stage === 'blocked' ? 'pr-stop' : ''}`}>
    <div className="pr-bar"><span>Network trace</span><span className="pr-signal">● &nbsp;Incident replay</span></div>
    <div className="pr-map" key={stage}>
      <Station name="Alice" role="Sender" />{lane('left')}
      <Station name="Mallory" role={stage === 'message_open' ? 'Editing plaintext' : 'Simulated relay'} relay />{lane('right')}
      <Station name="Bob" role="Recipient" />
    </div>
    <div className="pr-map-foot"><span>{key ? '◇ Public key' : stage === 'message_open' ? '▧ Payment plaintext' : '▣ Encrypted packet'}</span>
      <span>{stage === 'blocked' ? 'Authentication failed' : stage === 'signed' ? 'Authenticated exchange' : state.sessions ? 'Two sessions identified' : 'Unauthenticated exchange'}</span>
    </div>
  </section>;
}

function Choice({ legend, options, value, set }) {
  return <fieldset className="pr-choices"><legend>{legend}</legend>{options.map(([id, label]) =>
    <label key={id} className={value === id ? 'pr-selected' : ''}>
      <input type="radio" name="evidence-choice" checked={value === id} onChange={() => set(id)} />{label}
    </label>)}</fieldset>;
}

function Inspector({ state }) {
  return <details className="pr-inspector"><summary>Crypto inspector</summary>
    <dl><dt>Classroom DH group</dt><dd>p = {state.group.p} · g = {state.group.g}</dd>
      <dt>Original public keys</dt><dd>Alice {state.originals.Alice} · Bob {state.originals.Bob}</dd>
      {state.sessions && <><dt>Received public keys</dt><dd>Alice {state.sent.Alice.public} · Bob {state.sent.Bob.public}</dd>
        <dt>Disclosed secrets</dt><dd>K₁ = {state.sessions.K1} · K₂ = {state.sessions.K2}</dd>
        <dt>Message keys</dt><dd>SHA-256 of the domain-separated DH secret → AES-256-GCM</dd></>}
      {state.packet && <><dt>96-bit IV</dt><dd>{state.packet.iv}</dd>
        <dt>Ciphertext</dt><dd>{state.packet.ciphertext.slice(0, -32)}</dd>
        <dt>128-bit tag</dt><dd>{state.packet.ciphertext.slice(-32)}</dd></>}
    </dl></details>;
}

function KeyPanel({ to, state, act }) {
  const [exponent, setExponent] = useState('');
  const sender = to === 'Alice' ? 'Bob' : 'Alice';
  const { group, originals } = state;
  const calculated = relayPublicKey(Number(exponent), group);
  return <fieldset className="pr-key-panel">
    <legend>Replacement for {to}</legend>
    <p>{sender}’s original public key <b>{originals[sender]}</b></p>
      <label>Relay private exponent
        <select id={'exponent-' + to} value={exponent} onChange={e => setExponent(e.target.value)}>
          <option value="">Choose an exponent</option>
          {Array.from({ length: group.p - 2 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
        </select></label>
      <p aria-live="polite">{calculated === null ? 'Calculated public key' : 'Replacement prepared'}<br /><b>{group.g}<sup>{exponent || 'x'}</sup> mod {group.p} = {calculated ?? '…'}</b></p>
      <button type="button" className="btn-cyber btn-cyber-cyan pr-action" disabled={calculated === null}
        onClick={() => act('send', { to, exponent: Number(exponent), public: calculated })}>REPLACE &amp; FORWARD TO {to.toUpperCase()}</button>
  </fieldset>;
}

export function Workbench({ state, busy, act, onBack }) {
  const { stage, packet } = state;
  const [choice, setChoice] = useState('');
  const [draft, setDraft] = useState(state.draft ?? state.source ?? '');
  const [phase, heading, objective] = SCENE[stage];
  const titleRef = useRef(null);
  useEffect(() => { if (state.revision) titleRef.current?.focus({ preventScroll: true }); }, []);
  const action = (label, name, payload = {}, disabled = false) =>
    <button type="button" className="btn-cyber btn-cyber-cyan pr-action" disabled={busy || disabled}
      onClick={() => act(name, payload)}>{label} <span aria-hidden="true">→</span></button>;
  const choices = (legend, options) =>
    <Choice legend={legend} options={options} value={choice} set={setChoice} />;
  const sessionChoice = () => choices('Session key', [['K1', 'K₁ · Alice ↔ Mallory'], ['K2', 'K₂ · Mallory ↔ Bob']]);
  let controls;
  if (stage === 'alice_wire' || stage === 'bob_wire') {
    const sender = stage === 'alice_wire' ? 'Alice' : 'Bob';
    controls = <><p>{sender}’s original public key · {state.originals[sender]}</p>{action('INTERCEPT PACKET', 'capture')}</>;
  } else if (stage === 'alice_held' || stage === 'bob_held') {
    controls = <KeyPanel to={stage === 'alice_held' ? 'Bob' : 'Alice'} state={state} act={act} />;
  } else if (stage === 'to_bob' || stage === 'to_alice') {
    const to = stage === 'to_bob' ? 'Bob' : 'Alice';
    controls = <><p>{to} received public key <b>{state.sent[to].public}</b></p>
      {to === 'Bob' ? action('Continue to Bob’s reply', 'continue') : action('Establish sessions', 'establish')}</>;
  } else if (stage.endsWith('_wire')) {
    controls = action('Capture packet', 'capture');
  } else if (stage === 'split') {
    controls = <><div className="pr-log">
      <span>Alice ↔ Mallory · K₁ = {state.originals.Alice}<sup>{state.sent.Alice.exponent}</sup> mod {state.group.p} = <b>{state.sessions.K1}</b></span>
      <span>Mallory ↔ Bob · K₂ = {state.originals.Bob}<sup>{state.sent.Bob.exponent}</sup> mod {state.group.p} = <b>{state.sessions.K2}</b></span>
    </div>{action('Open payment trace', 'play')}</>;
  } else if (stage === 'message_held') {
    controls = <><div className="pr-packet"><small>Sealed capture · AES-GCM</small><code>{packet.ciphertext.slice(0, 48)}…</code></div>
      {sessionChoice()}{action('Decrypt packet', 'decrypt', { key: choice }, !choice)}</>;
  } else if (stage === 'message_open') {
    controls = <><blockquote><small>Alice’s original payment</small>{state.source}</blockquote>
      <label className="pr-editor">Modified payment
      <textarea value={draft} maxLength={256} rows={3} spellCheck={false} onChange={e => setDraft(e.target.value)} /></label>
      {sessionChoice()}{action('ENCRYPT MODIFIED MESSAGE', 'encrypt', { text: draft, key: choice }, !choice || draft === state.source)}</>;
  } else if (stage === 'packet_ready') {
    controls = <><div className="pr-packet"><small>AES-GCM · outbound payment</small><code>{packet.ciphertext.slice(0, 32)}…</code></div>
      {action('FORWARD TO BOB', 'deliver', { packet })}
      <button type="button" className="btn-cyber" onClick={() => act('edit')}>Edit message again</button></>;
  } else if (stage === 'complete') {
    controls = <><blockquote><small>BOB — RECEIVED MESSAGE</small>{state.received}</blockquote>
      <div className="pr-receipt"><span>DELIVERY SUCCESSFUL</span><strong>${state.completion.reward.toLocaleString('en-US')} {state.payout ? 'credited' : 'previously credited'}</strong></div>
      <button type="button" className="btn-cyber btn-cyber-cyan pr-action" onClick={onBack}>RETURN TO MARKETPLACE</button>
      {action('Optional defense · Try authenticated keys', 'defend')}</>;
  } else if (stage === 'signed') {
    controls = <>{choices('Key to verify with the pairwise HMAC', [
      [state.originals.Alice, 'Alice’s original · ' + state.originals.Alice],
      [state.sent.Bob.public, 'Your replacement · ' + state.sent.Bob.public]])}
      {action('Verify at Bob', 'verify', { public: choice }, !choice)}
      {action('Leave optional defense', 'finish')}</>;
  } else {
    controls = <><p className="pr-lesson">Alice’s authentication tag binds her public key to this exchange. The replacement failed verification.</p>
      {action('FINISH CONTRACT', 'finish')}{action('REPLAY', 'defend')}</>;
  }
  return <section className={'pr-bench' + (stage === 'complete' || stage === 'blocked' ? ' pr-resolved' : '')}>
    <div className="pr-objective"><small>{stage === 'complete' ? 'Delivery receipt' : stage === 'signed' || stage === 'blocked' ? 'Contract completed · Optional defense' : 'Phase 0' + (phase + 1)}</small>
      <h2 ref={titleRef} tabIndex={-1}>{heading}</h2><p>{objective}</p></div>
    <fieldset className="pr-console" disabled={busy} aria-label="Packet controls">{controls}</fieldset>
  </section>;
}

export default function Lab4DH({ onBack, onBalanceUpdate }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [attempt, setAttempt] = useState(0);
  const active = useRef(null);
  const locked = useRef(false);
  const updateBalance = useRef(onBalanceUpdate);
  updateBalance.current = onBalanceUpdate;

  function apply(next) {
    setState(next);
    if (Number.isFinite(next.balance)) updateBalance.current?.(next.balance);
  }

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setFeedback('');
    api.post('/api/lab4/session', {}, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) apply(data); })
      .catch(err => { if (!controller.signal.aborted) setFeedback(err.response?.data?.error || 'Could not load your checkpoint.'); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [attempt]);

  async function act(action, payload = {}) {
    if (locked.current || busy || !state) return;
    locked.current = true;
    setBusy(true);
    setFeedback('');
    const { signal } = active.current;
    try {
      if (action === 'decrypt') {
        const key = await deriveMessageKey(state.sessions[payload.key], payload.key);
        payload = { ...payload, proof: await decryptMessage(state.packet, key) };
      }
      const { data } = await api.post('/api/lab4/action', {
        run: state.run, revision: state.revision, action, ...payload,
      }, { signal });
      if (!signal.aborted) apply(data);
    } catch (err) {
      if (!signal.aborted) {
        const message = err.response?.data?.error || err.message || 'Connection lost. Retry this checkpoint.';
        setFeedback(message);
        if (err.response?.status === 409) {
          try {
            const { data } = await api.post('/api/lab4/session', {}, { signal });
            if (!signal.aborted) apply(data);
          } catch {
            if (!signal.aborted) {
              setState(null);
              setFeedback('Could not reload the saved checkpoint. Reconnect to resume.');
            }
          }
        } else if (err.isAxiosError && (!err.response || err.response.status >= 500)) {
          setState(null);
          setFeedback(err.response?.data?.error || 'The server could not confirm this action. Reload your saved checkpoint.');
        }
      }
    } finally {
      locked.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  const phase = state ? SCENE[state.stage][0] : 0;
  return <main className="phantom" lang="en">
    <nav aria-label="Contract navigation"><button onClick={onBack}>← Marketplace</button>
      {state && <button disabled={busy} onClick={() => act('reset')}>↻ Restart replay</button>}</nav>
    <header className="pr-title"><div><small>Contract #4 &nbsp;/&nbsp; MITM investigation</small>
      <h1>Operation <em>Phantom Relay</em></h1><p>Trace how Mallory redirected Alice’s payment to Bob.</p></div>
      <div className="pr-bounty"><small>{state?.completion ? 'Contract completed' : 'Contract reward'}</small><strong>$1,000</strong></div></header>
    <ol className="pr-phases" aria-label="Mission phases">{PHASES.map((name, i) =>
      <li key={name} className={i === phase ? 'current' : i < phase ? 'done' : ''} aria-current={i === phase ? 'step' : undefined}>
        <span>{i < phase ? '✓' : '0' + (i + 1)}</span>{name}</li>)}</ol>
    {state ? <>
      <Network state={state} busy={busy} onCapture={() => act('capture')} />
      <Workbench key={state.run + state.stage} state={state} busy={busy} act={act} onBack={onBack} />
    </> : <p className="pr-loading" role="status">{busy ? 'Opening incident trace…' : 'Trace unavailable.'}</p>}
    {feedback && <div role="alert" className="pr-feedback">{feedback}
      {!state && <button className="btn-cyber" onClick={() => setAttempt(n => n + 1)}>Reload checkpoint</button>}</div>}
    {!feedback && state?.notice && <p role="status" className="pr-notice">{state.notice}</p>}
    {state && <Inspector key={state.run} state={state} />}
  </main>;
}
