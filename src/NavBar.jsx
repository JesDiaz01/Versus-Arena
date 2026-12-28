// src/NavBar.jsx
// The site-wide navigation bar. Every page renders it and forwards ONE onNavigate(target)
// callback; App owns the routing. `active` marks the current page. The bar reads the
// session itself, so the signed-in-only links stay right without each page passing a user.
import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Menu, X } from "lucide-react";
import { useAuth } from "./AuthContext";

const LINKS = [
  ["home", "Arena"],
  ["categories", "Ranked"],
  ["goku", "Can it beat Goku?"],
  ["tools", "Tools"],
  ["leaderboard", "Leaderboard"],
  ["about", "About"],
  ["faq", "FAQ"],
];

export default function NavBar({ onNavigate, active }) {
  const { user } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const links = user ? [...LINKS, ["mybattles", "My Battles"]] : LINKS;

  function go(target) {
    return (e) => {
      e.preventDefault();
      setMenuOpen(false);
      onNavigate(target);
    };
  }

  const items = links.map(([target, label]) => (
    <li key={target}>
      <a href="#" aria-current={active === target ? "page" : undefined} onClick={go(target)}>{label}</a>
    </li>
  ));

  return (
    <nav className="navbar" aria-label="Main">
      <div className="nav-inner">
        <a className="logo" href="#" onClick={go("home")}>Versus <span>Arena</span></a>
        <ul className="nav-links">{items}</ul>
        <a className="nav-cta" href="#" aria-current={active === "signup" ? "page" : undefined} onClick={go(user ? "account" : "signup")}>
          {user ? "Account" : "Sign up free"}
        </a>
        <Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <Popover.Trigger className="nav-menu-btn" aria-label={menuOpen ? "Close menu" : "Open menu"}>
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="popover nav-menu" align="end" sideOffset={10} collisionPadding={12}>
              <ul>{items}</ul>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </nav>
  );
}
