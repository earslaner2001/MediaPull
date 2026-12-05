import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import NumberFlow from '@number-flow/react';
import { ArrowDownToLine, ArrowRight, ArrowUpRight, AudioLines, Check, ChevronRight, CirclePlay, Clapperboard, Copy, Cpu, FileVideo, GitFork, Layers3, Menu, MonitorPlay, Star, Terminal, X } from 'lucide-react';
import { Toaster, toast } from 'sonner';
import './style.css';
import AuthNav from './components/AuthNav';
import Monitor from './components/Monitor';
import Pipeline from './components/Pipeline';
import Pricing from './components/Pricing';
import { getInstaller, releases, repo, useRepository } from './github';
import { gumroadPro } from './purchase';
import { useAuth } from './useAuth';

const docs = `${repo}#readme`;
const clone = 'git clone https://github.com/earslaner2001/MediaPull.git';
const presets = [
  { title: 'YouTube 4K HDR', source: 'VP9 / AV1', file: 'alpine-sequence.mp4', codec: 'avc1 / yuv420p', detail: '3840×2160 - AAC', icon: CirclePlay },
  { title: 'TikTok No-Watermark', source: 'ByteVC1 HEVC', file: 'vertical-cut.mp4', codec: 'avc1 / yuv420p', detail: '1080×1920 - AAC', icon: AudioLines },
  { title: 'Apple ProRes 422 HQ', source: 'VP9 / AV1', file: 'alpine-master.mov', codec: 'prores_ks .mov', detail: '10-bit - 4:2:2', icon: Clapperboard },
];

function Logo() {
  return <a className="brand" href="/" aria-label="MediaPull homepage"><img src="/icon.png" alt="" width="31" height="31" />MediaPull</a>;
}

function Download({ installer, small = false }: { installer: string | null; small?: boolean }) {
  return <a className={`download ${small ? 'small' : ''}`} href={installer ?? releases} onClick={async event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (installer) { toast.success('Downloading MediaPull v2.4.3 Setup...'); return; }
    event.preventDefault();
    const url = await getInstaller();
    if (url) { toast.success('Downloading MediaPull v2.4.3 Setup...'); window.location.assign(url); }
    else toast.error('Installer unavailable. Check the latest release.', { action: { label: 'Releases ↗', onClick: () => window.location.assign(releases) } });
  }}><ArrowDownToLine size={16}/> <span>Download for Windows <span className="extension">(.exe)</span></span></a>;
}

function CopyButton({ value, command = false }: { value: string; command?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (copied) { const timer = setTimeout(() => setCopied(false), 1800); return () => clearTimeout(timer); }
  }, [copied]);
  return <button type="button" className={command ? 'command' : 'copy'} aria-label={command ? 'Copy git clone command' : 'Copy output summary'} onClick={async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); toast.success(command ? 'Command copied' : 'Output summary copied'); }
    catch { toast.error('Clipboard access unavailable. Select and copy the text instead.'); }
  }}>
    {command && <><Terminal size={16}/><code>{value}</code></>}
    {copied ? <Check size={15}/> : <Copy size={15}/>}
    {!command && <span>{copied ? 'Copied' : 'Copy summary'}</span>}
  </button>;
}

function Queue({ active, select }: { active: number; select: (i: number) => void }) {
  const row = presets[active];
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  return <section className="queue" id="preview" aria-label="Interactive queue preview">
    <div className="queue-bar"><div className="console-label"><Terminal size={16}/>TRANSCODE QUEUE<span className="slash">-</span><span className="dim">SIMULATOR</span></div><div className="live"><i/> Live preview</div></div>
    <div className="tabs" role="tablist" aria-label="Output preset">{presets.map(({title, icon: Icon}, i) =>
      <button key={title} ref={el => { buttons.current[i] = el; }} role="tab" id={`tab-${i}`} aria-selected={i === active} aria-controls="queue-result" tabIndex={i === active ? 0 : -1}
        onClick={() => select(i)} onKeyDown={e => {
          const next = ({ArrowRight: (i+1)%3, ArrowLeft: (i+2)%3, Home: 0, End: 2} as Record<string,number>)[e.key];
          if (next !== undefined) { e.preventDefault(); select(next); buttons.current[next]?.focus(); }
        }}><Icon size={15}/>{title}</button>
    )}</div>
    <div className="queue-data" id="queue-result" role="tabpanel" aria-labelledby={`tab-${active}`}>
      <div><small>SOURCE CODEC</small><span><FileVideo size={15}/>{row.source}</span></div>
      <div><small>ENGINE STATUS</small><span>Transcoding <ArrowRight size={13}/><b>Editor-Ready</b></span></div>
      <div><small>OUTPUT FILE</small><span>{row.file}</span><code>{row.codec} - {row.detail}</code></div>
      <CopyButton key={row.title} value={`${row.title} | ${row.source} → Editor-Ready | ${row.file} | ${row.codec} | ${row.detail}`}/>
    </div>
  </section>;
}

function SectionTitle({ n, label, title }: { n: string; label: string; title: string }) {
  return <div className="section-title"><div className="eyebrow"><span className="index">{n} -</span>{label}</div><h2>{title}</h2></div>;
}

function App() {
  const { stars, installer } = useRepository();
  const googleHost = useRef<HTMLDivElement>(null);
  const { user, error, signOut } = useAuth(googleHost);
  const [active, select] = useState(0);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    const aliases: Record<string,string> = { ozellikler:'features', nasil:'pipeline', indir:'install', pro:'pro' };
    const key = location.hash.slice(1) || location.pathname.split('/')[1];
    if (key) document.getElementById(aliases[key] ?? key)?.scrollIntoView();
  }, []);
  return <>
    <header className="site-nav"><div className="wrap nav-row"><div className="identity"><Logo/><span className="version">v2.4.3</span></div>
      <nav className={menu ? 'links open' : 'links'} id="navigation" onClick={() => setMenu(false)}>
        <a href={docs}>Documentation <ArrowUpRight size={13}/></a><a href="#features">Features</a><a href="#pro">Pro</a>
      </nav><div className="nav-actions">
      {!user?.isPro ? <a className="buy-pro" href={gumroadPro} target="_blank" rel="noopener noreferrer">Get Pro</a> : null}
      <AuthNav hostRef={googleHost} user={user} error={error} signOut={signOut} />
      <a className="stars" href={`${repo}/stargazers`} aria-label={`${stars} GitHub stars`}><Star size={15}/><NumberFlow value={stars} locales="en-US"/></a>
      <Download installer={installer} small/><button className="menu-toggle" onClick={() => setMenu(!menu)} aria-label={menu ? 'Close navigation' : 'Open navigation'} aria-expanded={menu} aria-controls="navigation">{menu ? <X/> : <Menu/>}</button></div>
    </div></header>
    <main className="wrap">
      <section className="hero"><div className="hero-copy"><div className="hero-badge"><i/> OPEN SOURCE - WINDOWS DESKTOP - ZERO CODEC ERRORS</div>
        <h1>Stop Fighting <span>Black Screens</span> in Premiere &amp; After Effects.</h1>
        <p>Download YouTube, X, and watermark-free TikTok videos directly into editor-ready <strong>H.264 (yuv420p)</strong> or <strong>Apple ProRes 422 HQ (.mov)</strong>. Built with yt-dlp, Deno, and FFmpeg.</p>
        <div className="hero-actions"><Download installer={installer}/><a className="secondary" href={repo}><GitFork size={16}/>View source<ArrowUpRight size={13}/></a></div>
      </div><div className="hero-monitor"><Monitor preset={active}/></div></section>
      <Queue active={active} select={select}/>
      <section className="section" id="pipeline"><SectionTitle n="01" label="SIGNAL ROUTING" title="Automatic Transcode Pipeline"/><Pipeline/></section>
      <section className="section" id="features"><SectionTitle n="02" label="TECHNICAL FEATURES" title="Built for the edit."/>
        <div className="features">{[
          { icon: MonitorPlay, title: 'Zero-Crash Codecs', text: <>Forces <code>libx264 -pix_fmt yuv420p</code> + AAC (avc1) or 10-bit Apple ProRes 422 HQ (.mov), so your timeline never chokes on VP9, AV1, or HEVC.</>, tag:'CODEC COMPATIBILITY' },
          { icon: Layers3, title: 'Watermark-Free TikTok', text: <>Paste standard links, <code>vm.tiktok.com</code>, <code>vt.tiktok.com</code>, or <code>/t/</code> short URLs. Skip watermarked streams and re-encode ByteVC1 automatically, without cookies.</>, tag:'SOURCE HANDLING' },
          { icon: Cpu, title: 'Silent Auto-Updates & Native Speed', text: <><code>electron-updater</code> delivers updates via GitHub Releases. Local FFmpeg processing means zero cloud upload limits, with strict Electron sandboxing.</>, tag:'LOCAL RUNTIME' },
        ].map(({ icon: Icon, title, text, tag }, i) => <article key={title}><div className="feature-top"><Icon size={23}/><small>F - 0{i+1}</small></div><h3>{title}</h3><p>{text}</p><small className="feature-tag"><ChevronRight size={12}/>{tag}</small></article>)}</div>
      </section>
      <Pricing isPro={Boolean(user?.isPro)} />
      <section className="install section" id="install"><div className="eyebrow"><span className="index">04 -</span>QUICK INSTALL</div><h2>Get MediaPull.</h2><p>Install the Windows app or clone the source to build it yourself.</p><div className="install-actions"><Download installer={installer}/><CopyButton value={clone} command/>{!user?.isPro ? <a className="secondary" href={gumroadPro} target="_blank" rel="noopener noreferrer">Buy Pro - $4.99<ArrowUpRight size={13}/></a> : null}</div></section>
    </main>
    <footer><div className="wrap foot"><Logo/><span>Built for video editors.</span><div><a href={`${repo}/blob/HEAD/LICENSE`}>MIT License</a><a href={repo}>GitHub <ArrowUpRight size={13}/></a></div></div></footer>
    <Toaster theme="dark" position="bottom-right" closeButton/>
  </>;
}

createRoot(document.getElementById('root')!).render(<App/>);
