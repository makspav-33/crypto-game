import React, { useMemo, useRef, useState, useEffect } from 'react';
import { decryptBlock, isBits, P10, P8, IP, EP, P4, IP_INVERSE, S0, S1 } from '../utils/sdes';
import './Lab3SDES.css';

const TARGET = { key: '1010000010', ciphertext: '10111101' };
const FIELDS = [
  ['user_k1', 'K1'], ['user_k2', 'K2'], ['user_ip', 'Initial permutation (IP)'],
  ['user_round1', 'Round 1 output (K2)'], ['user_sw', 'Switch (SW)'],
  ['user_round2', 'Round 2 output (K1)'], ['user_plaintext', 'Plaintext (IP⁻¹)'],
];
const blankAnswers = () => Object.fromEntries(FIELDS.map(([field]) => [field, '']));

function BitRow({ label, bits }) {
  return <div className="sdes-bit-row"><span>{label}</span><code>{bits}</code></div>;
}

function Permutation({ title, input, positions }) {
  const [active, setActive] = useState(null);
  return <div className="sdes-permutation">
    <h3>{title}</h3>
    <p className="sdes-muted">Focus or hover over an output bit to trace its source. Positions start at 1.</p>
    <div className="sdes-bits" aria-label={`${title} input`}>
      {[...input].map((bit, i) => <span key={i} className={positions[active] === i + 1 ? 'sdes-bit active' : 'sdes-bit'}>
        <small>{i + 1}</small>{bit}
      </span>)}
    </div>
    <div className="sdes-bits" aria-label={`${title} output`}>
      {positions.map((source, i) => <button key={i} type="button" className={`sdes-bit ${active === i ? 'active' : ''}`}
        onFocus={() => setActive(i)} onBlur={() => setActive(null)} onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}
        aria-label={`Output bit ${i + 1}: ${input[source - 1]}, from input position ${source}`}>
        <small>←{source}</small>{input[source - 1]}
      </button>)}
    </div>
    <code className="sdes-muted">Mapping: [{positions.join(', ')}]</code>
  </div>;
}

function SBox({ name, matrix, lookup }) {
  return <div className="sdes-sbox">
    <h3>{name}: <code>{lookup.input} → {lookup.output}</code></h3>
    <p>Row (outer bits): <code>{lookup.input[0]}{lookup.input[3]}</code> = {lookup.row}; column (inner bits): <code>{lookup.input.slice(1, 3)}</code> = {lookup.column}</p>
    <table>
      <caption>{name} lookup table — selected value: {lookup.value}</caption>
      <thead><tr><th scope="col">r / c</th>{[0, 1, 2, 3].map((col) => <th scope="col" key={col}>{col}</th>)}</tr></thead>
      <tbody>{matrix.map((row, r) => <tr key={r}><th scope="row">{r}</th>{row.map((value, c) => (
        <td key={c} className={r === lookup.row && c === lookup.column ? 'selected' : ''}>{value}</td>
      ))}</tr>)}</tbody>
    </table>
  </div>;
}

function Round({ trace, keyName }) {
  return <div className="sdes-stack">
    <div className="sdes-columns">
      <BitRow label="L (left half)" bits={trace.left} />
      <BitRow label="R (right half)" bits={trace.right} />
    </div>
    <Permutation title="1. Expansion / Permutation (E/P)" input={trace.right} positions={EP} />
    <div className="sdes-operation">
      <h3>2. XOR with {keyName}</h3>
      <BitRow label="E/P(R)" bits={trace.expanded} />
      <BitRow label={`⊕ ${keyName}`} bits={trace.key} />
      <BitRow label="Result" bits={trace.mixed} />
    </div>
    <div className="sdes-columns">
      <SBox name="S0" matrix={S0} lookup={trace.s0} />
      <SBox name="S1" matrix={S1} lookup={trace.s1} />
    </div>
    <Permutation title="3. P4 on S0 || S1" input={trace.combined} positions={P4} />
    <div className="sdes-operation">
      <h3>4. XOR with L, preserve R</h3>
      <BitRow label="L" bits={trace.left} />
      <BitRow label="⊕ P4" bits={trace.p4} />
      <BitRow label="New L" bits={trace.new_left} />
      <BitRow label="Fk output = new L || R" bits={trace.output} />
    </div>
  </div>;
}

export default function Lab3SDES({ onBack }) {
  const [key, setKey] = useState('');
  const [ciphertext, setCiphertext] = useState('');
  const [answers, setAnswers] = useState(blankAnswers);
  const [step, setStep] = useState(0);
  const [roundStep, setRoundStep] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  const validKey = isBits(key, 10), validCiphertext = isBits(ciphertext, 8);
  const trace = useMemo(() => validKey && validCiphertext ? decryptBlock(key, ciphertext) : null, [key, ciphertext, validKey, validCiphertext]);

  useEffect(() => () => {
    const controller = pending.current;
    pending.current = null;
    controller?.abort();
  }, []);

  const clearSubmission = () => {
    setAnswers(blankAnswers()); setResult(null); setError('');
  };
  const changeTarget = (setter) => (event) => {
    setter(event.target.value); clearSubmission(); setStep(0); setRoundStep(0);
  };
  const loadTargets = () => {
    setKey(TARGET.key); setCiphertext(TARGET.ciphertext); clearSubmission(); setStep(0); setRoundStep(0);
  };
  const fillAnswers = () => {
    setAnswers({ user_k1: trace.key_schedule.k1, user_k2: trace.key_schedule.k2,
      user_ip: trace.ip, user_round1: trace.round1.output, user_sw: trace.sw,
      user_round2: trace.round2.output, user_plaintext: trace.plaintext });
    setResult(null); setError('');
  };

  const verify = async (event) => {
    event.preventDefault();
    if (!trace || busy || !FIELDS.every(([field]) => isBits(answers[field], 8))) return;
    setBusy(true); setError(''); setResult(null);
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('/api/lab3/verify-sdes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, ciphertext, ...answers }), signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || `Verification failed (HTTP ${response.status}).`);
      setResult(data);
    } catch (err) {
      if (!controller.signal.aborted || pending.current === controller) {
        setError(err.name === 'AbortError' ? 'Verification timed out. Please try again.' : err.message || 'Unable to reach the server.');
      }
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  };

  const stages = ['IP', 'Round 1 · K2', 'Switch', 'Round 2 · K1', 'IP⁻¹'];
  return <main className="lab3-sdes" lang="en" aria-busy={busy}>
    {onBack && <button type="button" className="btn-cyber" onClick={onBack}>← Marketplace</button>}
    <section className="sdes-panel">
      <p className="sdes-caption">CONTRACT #3 // S-DES // REWARD: $750</p>
      <h1>S-DES Feistel Inspector</h1>
      <p>Trace a 10-bit key through P10 and P8, then decrypt an 8-bit block. Decryption uses <strong>K2 first, then K1</strong>.</p>
      <div className="sdes-columns">
        <label htmlFor="sdes-key">10-bit Key
          <input id="sdes-key" value={key} onChange={changeTarget(setKey)} disabled={busy} inputMode="numeric" pattern="[01]{10}" maxLength={10}
            placeholder={TARGET.key} autoComplete="off" spellCheck={false} aria-invalid={Boolean(key && !validKey)} aria-describedby="sdes-key-help" />
          <small id="sdes-key-help" className={key && !validKey ? 'sdes-invalid' : 'sdes-muted'}>Exactly 10 bits, using 0 and 1 only.</small>
        </label>
        <label htmlFor="sdes-ciphertext">8-bit Ciphertext
          <input id="sdes-ciphertext" value={ciphertext} onChange={changeTarget(setCiphertext)} disabled={busy} inputMode="numeric" pattern="[01]{8}" maxLength={8}
            placeholder={TARGET.ciphertext} autoComplete="off" spellCheck={false} aria-invalid={Boolean(ciphertext && !validCiphertext)} aria-describedby="sdes-ciphertext-help" />
          <small id="sdes-ciphertext-help" className={ciphertext && !validCiphertext ? 'sdes-invalid' : 'sdes-muted'}>Exactly 8 bits. Leading zeroes are significant.</small>
        </label>
      </div>
      <button type="button" className="btn-cyber btn-cyber-cyan" onClick={loadTargets} disabled={busy}>Load Mission Targets</button>
    </section>

    {trace ? <>
      <nav className="sdes-tabs" aria-label="Inspector workflow">
        {['1. Key Generation', '2. Feistel Decryption', '3. Submission'].map((label, index) => (
          <button type="button" key={label} className={`btn-cyber ${step === index ? 'sdes-current' : ''}`} aria-current={step === index ? 'step' : undefined} onClick={() => setStep(index)}>{label}</button>
        ))}
      </nav>

      <section className="sdes-panel" aria-label={`Step ${step + 1}`}>
        {step === 0 && <>
          <h2>Step 1 // Key Generation</h2>
          <Permutation title="P10" input={key} positions={P10} />
          <div className="sdes-operation">
            <h3>LS-1: rotate each 5-bit half left by 1</h3>
            <BitRow label="Before (P10)" bits={`${trace.key_schedule.p10.slice(0, 5)} | ${trace.key_schedule.p10.slice(5)}`} />
            <BitRow label="After LS-1" bits={`${trace.key_schedule.ls1.slice(0, 5)} | ${trace.key_schedule.ls1.slice(5)}`} />
          </div>
          <Permutation title="P8 → K1" input={trace.key_schedule.ls1} positions={P8} />
          <BitRow label="K1" bits={trace.key_schedule.k1} />
          <div className="sdes-operation">
            <h3>LS-2: rotate each LS-1 half left by 2</h3>
            <p className="sdes-muted">The shifts are cumulative: K2 starts from LS-1, not from P10.</p>
            <BitRow label="Before (LS-1)" bits={`${trace.key_schedule.ls1.slice(0, 5)} | ${trace.key_schedule.ls1.slice(5)}`} />
            <BitRow label="After LS-2" bits={`${trace.key_schedule.ls2.slice(0, 5)} | ${trace.key_schedule.ls2.slice(5)}`} />
          </div>
          <Permutation title="P8 → K2" input={trace.key_schedule.ls2} positions={P8} />
          <BitRow label="K2" bits={trace.key_schedule.k2} />
        </>}

        {step === 1 && <>
          <h2>Step 2 // Feistel Decryption</h2>
          <nav className="sdes-tabs" aria-label="Decryption stages">
            {stages.map((label, index) => <button type="button" key={label} className={`btn-cyber ${roundStep === index ? 'sdes-current' : ''}`}
              aria-current={roundStep === index ? 'step' : undefined} onClick={() => setRoundStep(index)}>{label}</button>)}
          </nav>
          {roundStep === 0 && <Permutation title="Initial Permutation (IP)" input={ciphertext} positions={IP} />}
          {roundStep === 1 && <Round trace={trace.round1} keyName="K2" />}
          {roundStep === 2 && <div className="sdes-operation">
            <h3>SW: swap the two 4-bit halves</h3>
            <BitRow label="Before: L || R" bits={`${trace.round1.output.slice(0, 4)} | ${trace.round1.output.slice(4)}`} />
            <BitRow label="After: R || L" bits={`${trace.sw.slice(0, 4)} | ${trace.sw.slice(4)}`} />
            <BitRow label="SW output" bits={trace.sw} />
          </div>}
          {roundStep === 3 && <Round trace={trace.round2} keyName="K1" />}
          {roundStep === 4 && <>
            <p>No swap follows Round 2. Apply IP⁻¹ directly to its output.</p>
            <Permutation title="Inverse Initial Permutation (IP⁻¹)" input={trace.round2.output} positions={IP_INVERSE} />
            <BitRow label="Plaintext (8-bit block)" bits={trace.plaintext} />
          </>}
          <div className="sdes-actions">
            <button type="button" className="btn-cyber" disabled={roundStep === 0} onClick={() => setRoundStep((s) => s - 1)}>← Previous operation</button>
            <button type="button" className="btn-cyber" disabled={roundStep === 4} onClick={() => setRoundStep((s) => s + 1)}>Next operation →</button>
          </div>
        </>}

        {step === 2 && <>
          <h2>Step 3 // Submit Your Calculations</h2>
          <p>Enter your 8-bit results, or copy the values from the local inspector. The server independently recomputes every submitted step.</p>
          <button type="button" className="btn-cyber btn-cyber-cyan" disabled={busy} onClick={fillAnswers}>Copy Inspected Values</button>
          <form className="sdes-stack" onSubmit={verify}>
            <div className="sdes-columns">
              {FIELDS.map(([field, label]) => <label key={field} htmlFor={`sdes-${field}`}>{label}
                <input id={`sdes-${field}`} value={answers[field]} required pattern="[01]{8}" maxLength={8} inputMode="numeric" disabled={busy}
                  autoComplete="off" spellCheck={false} placeholder="00000000" aria-invalid={Boolean(answers[field] && !isBits(answers[field], 8))}
                  onChange={(event) => { setAnswers((prev) => ({ ...prev, [field]: event.target.value })); setResult(null); setError(''); }} />
              </label>)}
            </div>
            <button type="submit" className="btn-cyber" disabled={busy || !FIELDS.every(([field]) => isBits(answers[field], 8))}>
              {busy ? 'Verifying…' : 'Verify Decryption (POST /api/lab3/verify-sdes)'}
            </button>
          </form>
        </>}
      </section>
      <div className="sdes-actions">
        <button type="button" className="btn-cyber" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>← Previous step</button>
        <button type="button" className="btn-cyber" disabled={step === 2} onClick={() => setStep((s) => s + 1)}>Next step →</button>
      </div>
    </> : <div className="sdes-panel sdes-muted">Awaiting valid mission targets. Enter binary values or select Load Mission Targets to begin.</div>}

    <section className={`sdes-panel sdes-terminal ${result ? 'sdes-success' : error ? 'sdes-error' : ''}`} aria-label="Verification terminal" aria-live="polite" aria-atomic="true">
      <h2>Verification Terminal</h2>
      {busy ? <p>TRANSMITTING CALCULATIONS…</p> : error ? <p role="alert">ACCESS DENIED // {error}</p> : result ? <>
        <h3>{result.message}</h3>
        <p>Contract reward: <strong>${result.reward}</strong></p>
        <BitRow label="Decrypted block" bits={result.decrypted_text} />
        <code>{result.flag}</code>
      </> : <p className="sdes-muted">STANDBY // No verification submitted.</p>}
    </section>
  </main>;
}
