// src/Footer.jsx
import { useState } from "react";
import { DISCORD_URL, DiscordIcon } from "./DiscordLink";

const TIKTOK_URL = "https://www.tiktok.com/@versus.arena.offic";
const KOFI_URL = "https://ko-fi.com/versus_arena";
const CONTACT_EMAIL = "versusarenahq@gmail.com";

const PAGES = [
  ["home", "Arena"],
  ["leaderboard", "Leaderboard"],
  ["about", "About"],
  ["faq", "FAQ"],
  ["privacy", "Privacy Policy"],
  ["disclaimer", "Disclaimer"],
];

export default function Footer({ onNavigate }) {
  const [copiedEmail, setCopiedEmail] = useState(false);

  function copyEmail() {
    navigator.clipboard.writeText(CONTACT_EMAIL).then(() => {
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2000);
    }).catch(() => {}); // the address is printed right below, so nothing is lost
  }

  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <div className="footer-logo">Versus <span>Arena</span></div>
          <p className="footer-tagline">An AI judge for fights between fictional characters.</p>
        </div>

        <div className="footer-links">
          <div className="footer-col">
            <div className="footer-col-title">Explore</div>
            {PAGES.map(([target, label]) => (
              <a key={target} href="#" onClick={(e) => { e.preventDefault(); onNavigate(target); }}>{label}</a>
            ))}
          </div>

          <div className="footer-col">
            <div className="footer-col-title">Connect</div>
            <a href={TIKTOK_URL} target="_blank" rel="noopener noreferrer">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d="M12.53.02C13.84 0 15.14.01 16.44 0c.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z" />
              </svg>
              TikTok
            </a>
            <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer"><DiscordIcon /> Discord</a>
            <a href={KOFI_URL} target="_blank" rel="noopener noreferrer">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d="M20 3H4v10c0 2.21 1.79 4 4 4h6c2.21 0 4-1.79 4-4v-3h2c1.11 0 2-.9 2-2V5c0-1.11-.89-2-2-2zm0 5h-2V5h2v3zM4 19h16v2H4z" />
              </svg>
              Support on Ko-fi
            </a>
          </div>

          <div className="footer-col">
            <div className="footer-col-title">Contact</div>
            <a href={`mailto:${CONTACT_EMAIL}`} onClick={copyEmail}>
              {copiedEmail ? "Email copied" : "Suggestions and bugs"}
            </a>
            <span className="footer-email-display">{CONTACT_EMAIL}</span>
          </div>
        </div>
      </div>

      <div className="footer-bottom">
        <span>&copy; {new Date().getFullYear()} Versus Arena. All rights reserved.</span>
      </div>
    </footer>
  );
}
