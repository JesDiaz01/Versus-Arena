import { useState, useEffect, useEffectEvent, useRef } from "react";
import "./App.css"; // first, so each component's own styles build on it
import SplashScreen from "./SplashScreen";
import BattleArena from "./BattleArena";
import SharedBattle from "./SharedBattle";
import About from "./About";
import FAQ from "./FAQ";
import Tools from "./Tools";
import Leaderboard from "./Leaderboard";
import Footer from "./Footer";
import PrivacyPolicy from "./PrivacyPolicy";
import Disclaimer from "./Disclaimer";
import ComingSoon from "./ComingSoon";
import AuthPanel from "./AuthPanel";
import MyBattles from "./MyBattles";
import NavBar from "./NavBar";
import WhatsNew from "./WhatsNew";
import { useAuth } from "./AuthContext";
import CanItBeatGoku from "./CanItBeatGoku";
import { EMPTY_FIGHTER, EMPTY_SETUP, SETTINGS } from "./arenaSetup";

// The splash plays once per browser tab session, not on every reload.
const SPLASH_KEY = "va-entered";
function hasEntered() {
  try { return window.sessionStorage.getItem(SPLASH_KEY) === "1"; } catch { return false; }
}

// A saved battle as arena setup, so it can be changed and run again. Saved settings are
// checked against the current choices: an old battle may carry one that no longer exists.
function setupFromBattle(data) {
  const fighter = (name, universe, feats) => ({
    ...EMPTY_FIGHTER,
    name: name || "",
    universe: universe || "",
    feats: Array.isArray(feats) ? feats : [],
  });
  const settings = { ...EMPTY_SETUP.settings };
  for (const { key, options } of SETTINGS) {
    if (options.some((o) => o.value === data[key])) settings[key] = data[key];
  }
  return { fighters: [fighter(data.f1, data.u1, data.claims1), fighter(data.f2, data.u2, data.claims2)], settings };
}

export default function App() {
  // Auth session, used only to gate the "My Battles" entry points (nav link +
  // account page). Anonymous users get user === null and see none of it.
  // `recovery` is true when the visitor arrived from a reset-password email.
  const { user, loading: authLoading, recovery, linkError } = useAuth();
  const [entered, setEntered] = useState(hasEntered);
  const [page, setPage] = useState("home");
  const [sharedBattle, setSharedBattle] = useState(null);
  const [sharedLoading, setSharedLoading] = useState(false);
  // null, "missing" (no such battle), or "retry" (it could not be loaded right now).
  const [sharedError, setSharedError] = useState(null);
  // Rising id of the newest shared-battle load, so one the visitor has left is ignored.
  const sharedRequestRef = useRef(0);
  // Share id of the battle currently open. get-battle returns only battle_data +
  // result, so SharedBattle cannot derive its own link -- it is handed down here.
  const [sharedBattleId, setSharedBattleId] = useState(null);
  // True when the open battle was reached from the My Battles list rather than from a
  // ?b= link, so closing it can return the user to their history instead of the arena.
  const [sharedFromHistory, setSharedFromHistory] = useState(false);
  const [showGoku, setShowGoku] = useState(false);
  // Counts "Sign up free" presses, so pressing it while already on the account page still
  // brings up the Sign Up tab.
  const [signupPresses, setSignupPresses] = useState(0);

  // What the visitor has entered for the next battle. It lives here, not in BattleArena, so
  // it survives in-site navigation: BattleArena unmounts on every page change, App never does.
  const [setup, setSetup] = useState(EMPTY_SETUP);
  // The verdict on screen in the arena, kept here for the same reason.
  const [fight, setFight] = useState(null);

  // What is on screen. `page` alone can't say: an open battle and the Goku mode are both
  // drawn while it reads "home".
  const viewKey = sharedBattleId || (showGoku ? "goku" : page);

  // When you switch pages, jump back to the top so you land at the start of the
  // new page (e.g. the arena on home) instead of staying scrolled down where the
  // footer was.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [viewKey]);

  // Fetch a saved battle and show it. fromHistory is true when it was opened from the My
  // Battles list, so closing it returns there instead of to the arena.
  function loadBattle(id, fromHistory) {
    const request = ++sharedRequestRef.current;
    const isCurrent = () => request === sharedRequestRef.current;
    setSharedBattle(null);
    setSharedError(null);
    setSharedLoading(true);
    setSharedBattleId(id);
    setSharedFromHistory(fromHistory);

    fetch("/api/get-battle?id=" + encodeURIComponent(id))
      .then(async function(r) {
        const data = await r.json().catch(() => null);
        if (!isCurrent()) return;
        if (r.ok && data) setSharedBattle(data);
        // Only a 404 (or a malformed id, 400) means the battle does not exist. Anything
        // else is a passing problem, and "not found" would tell people a good link is dead.
        else setSharedError(r.status === 404 || r.status === 400 ? "missing" : "retry");
      })
      .catch(function() { if (isCurrent()) setSharedError("retry"); })
      .finally(function() { if (isCurrent()) setSharedLoading(false); });
  }

  // Put one view on screen. A view is { page }, or { page: "battle", id, fromHistory }.
  // "goku" and "battle" are drawn by branches that come AFTER every page === "..." branch
  // below, so both need the page itself back on "home" or they would never appear.
  function showView(view) {
    sharedRequestRef.current++; // drop a battle that is still loading
    setSharedBattle(null);
    setSharedError(null);
    setSharedLoading(false);
    setSharedBattleId(null);
    setSharedFromHistory(false);
    setShowGoku(view.page === "goku");
    setPage(view.page === "goku" || view.page === "battle" ? "home" : view.page);
    if (view.page === "battle") loadBattle(view.id, view.fromHistory);
  }

  // Browser Back/Forward. Every in-site move stores its view in the browser's history, and
  // this puts it back on screen. Entries without a view are not ours (Supabase leaves one
  // when it clears an email link's token from the address), so they change nothing.
  const onHistoryMove = useEffectEvent((e) => {
    if (e.state && e.state.page) showView(e.state);
  });

  // On startup: open a shared battle (?b=<id>) or the Goku mode (?goku) straight from the
  // link, skipping the splash. After a refresh the browser still holds the view this entry
  // was labelled with, so the visitor stays on the page they were on. Then label the entry,
  // so Back can return to it.
  const openFirstView = useEffectEvent(() => {
    const params = new URLSearchParams(window.location.search);
    const battleId = params.get("b");
    const refreshed = window.history.state;
    let view = { page: "home" };
    if (refreshed && refreshed.page) view = refreshed;
    else if (battleId) view = { page: "battle", id: battleId, fromHistory: false };
    else if (params.get("goku") !== null) view = { page: "goku" };
    window.history.replaceState(view, "");
    if (view.page === "home") return;
    setEntered(true);
    showView(view);
  });

  useEffect(() => {
    openFirstView();
    window.addEventListener("popstate", onHistoryMove);
    return () => window.removeEventListener("popstate", onHistoryMove);
  }, []);

  // Single navigation entry point for the whole site. Every page forwards this to
  // NavBar, so a page needs one prop instead of a handler per link. "goku" is the
  // only target with an address of its own (?goku=1).
  function navigate(target) {
    if (target === "signup") setSignupPresses((n) => n + 1);
    // An open battle has its own address, so leaving it always counts as a move.
    const current = sharedBattleId ? "battle" : showGoku ? "goku" : page;
    if (target !== current) {
      window.history.pushState({ page: target }, "", target === "goku" ? "?goku=1" : window.location.pathname);
    } else {
      window.scrollTo(0, 0); // already here, so just return to the top
    }
    showView({ page: target });
  }

  // Re-open a saved battle by id from the My Battles list. The address becomes ?b=<id> so a
  // refresh or a copied address still finds the same battle.
  function openSavedBattle(id) {
    const view = { page: "battle", id, fromHistory: true };
    window.history.pushState(view, "", "?b=" + encodeURIComponent(id));
    showView(view);
  }

  // Close the open (or failed) shared battle and clear ?b= from the URL. A battle reached
  // from My Battles steps back to that list so the user keeps their place; one reached from
  // a link goes to the arena.
  function closeSharedBattle() {
    if (sharedFromHistory) {
      window.history.back();
      return;
    }
    window.history.replaceState({ page: "home" }, "", window.location.pathname);
    showView({ page: "home" });
  }

  // Load a saved battle's fighters, feats and settings into the arena and go there.
  function editSharedBattle(data) {
    setSetup(setupFromBattle(data));
    setFight(null);
    navigate("home");
  }

  function enter() {
    setEntered(true);
    try { window.sessionStorage.setItem(SPLASH_KEY, "1"); } catch { /* plays again next time */ }
  }

  // Arriving from an email link (valid recovery OR a dead/expired one) lands the
  // user with page still "home" and entered still false. Pin them to the accounts
  // page and mark the app entered, so that when the flag later clears (password
  // saved, or "Send a New Link" tapped) they STAY on the auth surface instead of
  // being bounced back to the splash screen or the arena.
  useEffect(() => {
    if (recovery || linkError) {
      setEntered(true);
      setPage("account");
    }
  }, [recovery, linkError]);

  // Skip the splash when the visitor arrived from a reset-password link: making
  // them click "Press to Start" before they can set a new password would look like
  // the link was broken.
  if (!entered && !recovery && !linkError) {
    return <SplashScreen onEnter={enter} />;
  }

  const footer = <Footer onNavigate={navigate} />;

  if (page === "about") {
    return (
      <>
        <About onNavigate={navigate} />
        {footer}
      </>
    );
  }

  if (page === "faq") {
    return (
      <>
        <FAQ onNavigate={navigate} />
        {footer}
      </>
    );
  }

  if (page === "tools") {
    return (
      <>
        <Tools onNavigate={navigate} />
        {footer}
      </>
    );
  }

  if (page === "leaderboard") {
    return (
      <>
        <Leaderboard onNavigate={navigate} />
        {footer}
      </>
    );
  }

  if (page === "privacy") {
    return (
      <>
        <PrivacyPolicy onNavigate={navigate} />
        {footer}
      </>
    );
  }

  if (page === "disclaimer") {
    return (
      <>
        <Disclaimer onNavigate={navigate} />
        {footer}
      </>
    );
  }

  // A reset-password link drops the user on whatever page the redirect targets
  // (usually home). Force the accounts page so the "set a new password" form is
  // actually visible -- otherwise the link appears to do nothing. Takes priority
  // over every other route, and clears itself once the password is saved.
  // "signup" and "account" are the same page; only "signup" opens on the Sign Up tab.
  if (page === "signup" || page === "account" || recovery || linkError) {
    return (
      <>
        <ComingSoon
          title={user ? "Your account" : "Join the Arena"}
          onNavigate={navigate}
          active="signup"
        >
          <AuthPanel
            key={page + signupPresses}
            initialMode={page === "signup" ? "signup" : "signin"}
            onViewBattles={() => navigate("mybattles")}
          />
        </ComingSoon>
        {footer}
      </>
    );
  }

  if (page === "categories") {
    return (
      <>
        <ComingSoon
          title="Ranked mode"
          onNavigate={navigate}
          active="categories"
        >
          <div className="about-section">
            <p className="about-lead">Ranked mode isn't live yet.</p>
            <p>
              When it opens you'll battle other users head to head and climb a global ladder,
              with placement battles at the start and a reset each season. Until then, every
              fight you run in the Arena is unranked.
            </p>
          </div>
        </ComingSoon>
        {footer}
      </>
    );
  }

  // "My Battles" is signed-in only: the branch is gated on `user`, so a logged-out
  // visitor (even one whose page state is stale) falls through to the normal app
  // instead of ever seeing the page.
  if (page === "mybattles" && authLoading) {
    return (
      <div className="sb-loading-screen">
        <div className="sb-loading-text">Loading your battles...</div>
      </div>
    );
  }
  if (page === "mybattles" && user) {
    return (
      <>
        <MyBattles onNavigate={navigate} onOpenBattle={openSavedBattle} />
        {footer}
      </>
    );
  }

  if (sharedLoading) {
    return (
      <div className="sb-loading-screen">
        <div className="sb-loading-text">Loading battle...</div>
      </div>
    );
  }

  if (sharedError) {
    return (
      <div className="sb-loading-screen">
        <div className="sb-error">
          <div className="sb-loading-text">
            {sharedError === "missing" ? "Battle not found" : "Couldn't load this battle"}
          </div>
          <p className="sb-error-text">
            {sharedError === "missing"
              ? "The link may be broken, or the battle may have been deleted."
              : "The Arena didn't answer in time. The link is probably fine, so give it another go."}
          </p>
          {sharedError === "retry" && (
            <button className="fight-btn" onClick={() => loadBattle(sharedBattleId, sharedFromHistory)}>
              Try Again
            </button>
          )}
          <button className="fight-btn" onClick={closeSharedBattle}>
            {sharedFromHistory ? "Back to My Battles" : "Go to the Arena"}
          </button>
        </div>
      </div>
    );
  }

  if (sharedBattle) {
    return (
      <>
        <SharedBattle
          battle={sharedBattle}
          battleId={sharedBattleId}
          fromHistory={sharedFromHistory}
          onNavigate={navigate}
          onClose={closeSharedBattle}
          onEdit={editSharedBattle}
        />
        {footer}
      </>
    );
  }

  if (showGoku) {
    return (
      <CanItBeatGoku
        onBackToArena={() => navigate("home")}
      />
    );
  }

  return (
    <div className="page">
      <NavBar onNavigate={navigate} active="home" />

      <main>
        <header className="hero">
          <h1>Who would win?</h1>
          <p>Pick any two characters and an AI judge argues out who wins.</p>
        </header>
        <BattleArena setup={setup} onSetup={setSetup} fight={fight} onFight={setFight} />
        <WhatsNew />
      </main>

      {footer}
    </div>
  );
}
