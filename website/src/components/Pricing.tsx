import { ArrowUpRight } from 'lucide-react';
import { releases } from '../github';
import { freeTier, gumroadPro, proTier } from '../purchase';

function SectionTitle({ n, label, title }: { n: string; label: string; title: string }) {
  return (
    <div className="section-title">
      <div className="eyebrow"><span className="index">{n} -</span>{label}</div>
      <h2>{title}</h2>
    </div>
  );
}

export default function Pricing({ isPro }: { isPro: boolean }) {
  return (
    <section className="section pricing" id="pro">
      <SectionTitle n="03" label="PURCHASE" title="Start free. Finish with Pro." />
      <p className="pricing-lead">
        Download the app at no cost. For 4K, ProRes, and lossless audio, buy a Pro key and paste it into the
        <strong> Upgrade to Pro</strong> window inside MediaPull.
      </p>
      <div className="pricing-grid">
        <article className="price-card">
          <p className="price-plan">Free</p>
          <p className="price-amount">$0</p>
          <p className="price-note">Forever</p>
          <ul className="price-list">{freeTier.map(item => <li key={item}>{item}</li>)}</ul>
          <a className="secondary price-cta" href={releases} target="_blank" rel="noopener noreferrer">
            Download free<ArrowUpRight size={13} />
          </a>
        </article>
        <article className="price-card featured">
          <p className="price-badge">Recommended</p>
          <p className="price-plan">Pro</p>
          <p className="price-amount">$4.99<span> lifetime</span></p>
          <p className="price-note">2 device seats</p>
          <ul className="price-list">{proTier.map(item => <li key={item}>{item}</li>)}</ul>
          {isPro ? (
            <p className="price-owned">Pro license active on this Google account.</p>
          ) : (
            <a className="download price-cta" href={gumroadPro} target="_blank" rel="noopener noreferrer">
              Buy Pro
            </a>
          )}
        </article>
      </div>
      <p className="pricing-foot">
        After checkout, paste the license from your email into <strong>Upgrade to Pro</strong> in the app. Valid on 2 devices.
        14-day money-back guarantee on Gumroad.
      </p>
    </section>
  );
}