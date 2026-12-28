import { useState, useEffect, useEffectEvent, useRef } from "react";
import SplashScreen from "./SplashScreen";
import BattleArena, { DEFAULT_ADJUST } from "./BattleArena";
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
import "./App.css";
import CanItBeatGoku from "./CanItBeatGoku";
import { PRESETS, PresetImg } from "./presets";

export default function App() {
  // Auth session, used only to gate the "My Battles" entry points (nav link +
  // account page). Anonymous users get user === null and see none of it.
  // `recovery` is true when the visitor arrived from a reset-password email.
  const { user, recovery, linkError } = useAuth();
  const [entered, setEntered] = useState(false);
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
  // Counts "Sign Up Free" presses, so pressing it while already on the account page still
  // brings up the Sign Up tab.
  const [signupPresses, setSignupPresses] = useState(0);

  // Battle INPUT state lives here (not in BattleArena) so it survives in-site
  // navigation: App never unmounts, but BattleArena does when you switch pages,
  // which would otherwise destroy these. Passed down to BattleArena as props.
  // (Verdict result, loading, and cancel state stay inside BattleArena.)
  const [f1, setF1] = useState("");
  const [f2, setF2] = useState("");
  const [u1, setU1] = useState("");
  const [u2, setU2] = useState("");
  const [override1, setOverride1] = useState(null);
  const [override2, setOverride2] = useState(null);
  const [claims1, setClaims1] = useState([]);
  const [claims2, setClaims2] = useState([]);
  const [draft1, setDraft1] = useState("");
  const [draft2, setDraft2] = useState("");
  const [battleType, setBattleType] = useState("Standard Fight");
  const [location, setLocation] = useState("Neutral Terrain");
  const [power, setPower] = useState("Canon Only");
  const [depth, setDepth] = useState("Quick Verdict");
  const [imgAdjust1, setImgAdjust1] = useState(DEFAULT_ADJUST);
  const [imgAdjust2, setImgAdjust2] = useState(DEFAULT_ADJUST);
  const [imgAdjusted1, setImgAdjusted1] = useState(false);
  const [imgAdjusted2, setImgAdjusted2] = useState(false);

  // Hero "matchup spotlight" rotator. loadPresetRef is handed to BattleArena, which
  // registers its loadPreset into .current, so tapping a spotlight shows that preset's
  // STORED verdict (no fetch). One preset shown at a time, auto-advancing every 5s.
  const loadPresetRef = useRef(null);
  const [presetIndex, setPresetIndex] = useState(0);
  const [presetPaused, setPresetPaused] = useState(false);
  const prevPreset = () => setPresetIndex(i => (i - 1 + PRESETS.length) % PRESETS.length);
  const nextPreset = () => setPresetIndex(i => (i + 1) % PRESETS.length);
  // Auto-advance every 5s; pause on hover; reset on any change (presetIndex in deps);
  // disabled under prefers-reduced-motion and skipped when there is only one preset.
  useEffect(() => {
    if (presetPaused || PRESETS.length <= 1) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setPresetIndex(i => (i + 1) % PRESETS.length), 5000);
    return () => clearInterval(t);
  }, [presetPaused, presetIndex]);

  // Warm the browser cache with every preset image once on mount, so that when the
  // rotator swaps to the next matchup the new src is already decoded and paints
  // instantly instead of lingering on the previous card's image for a beat.
  useEffect(() => {
    PRESETS.forEach(p => {
      if (p.image1) { const a = new Image(); a.src = p.image1; }
      if (p.image2) { const b = new Image(); b.src = p.image2; }
    });
  }, []);

  // When you switch pages, jump back to the top so you land at the start of the
  // new page (e.g. the arena on home) instead of staying scrolled down where the
  // footer was. Runs every time `page` changes.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);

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
  // link, skipping the splash. Then label this first history entry so Back can return to it.
  const openFirstView = useEffectEvent(() => {
    const params = new URLSearchParams(window.location.search);
    const battleId = params.get("b");
    let view = { page: "home" };
    if (battleId) view = { page: "battle", id: battleId, fromHistory: false };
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
    if (target !== (showGoku ? "goku" : page)) {
      window.history.pushState({ page: target }, "", target === "goku" ? "?goku=1" : window.location.pathname);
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
    return <SplashScreen onEnter={() => setEntered(true)} />;
  }

  if (page === "about") {
    return (
      <>
        <About onNavigate={navigate} />
        <Footer
          onHome={() => navigate("home")}
          onAbout={() => navigate("about")}
          onLeaderboard={() => navigate("leaderboard")}
          onPrivacy={() => navigate("privacy")}
          onDisclaimer={() => navigate("disclaimer")}
          onFaq={() => navigate("faq")}
        />
      </>
    );
  }

  if (page === "faq") {
    return (
      <>
        <FAQ onNavigate={navigate} />
        <Footer
          onHome={() => navigate("home")}
          onAbout={() => navigate("about")}
          onLeaderboard={() => navigate("leaderboard")}
          onPrivacy={() => navigate("privacy")}
          onDisclaimer={() => navigate("disclaimer")}
          onFaq={() => navigate("faq")}
        />
      </>
    );
  }

  if (page === "tools") {
    return (
      <>
        <Tools onNavigate={navigate} />
        <Footer
          onHome={() => navigate("home")}
          onAbout={() => navigate("about")}
          onLeaderboard={() => navigate("leaderboard")}
          onPrivacy={() => navigate("privacy")}
          onDisclaimer={() => navigate("disclaimer")}
          onFaq={() => navigate("faq")}
        />
      </>
    );
  }

  if (page === "leaderboard") {
    return (
      <>
        <Leaderboard onNavigate={navigate} />
        <Footer
          onHome={() => navigate("home")}
          onAbout={() => navigate("about")}
          onLeaderboard={() => navigate("leaderboard")}
          onPrivacy={() => navigate("privacy")}
          onDisclaimer={() => navigate("disclaimer")}
          onFaq={() => navigate("faq")}
        />
      </>
    );
  }

  if (page === "privacy") {
    return (
      <>
        <PrivacyPolicy onNavigate={navigate} />
        <Footer
          onHome={() => navigate("home")}
          onAbout={() => navigate("about")}
          onLeaderboard={() => navigate("leaderboard")}
          onPrivacy={() => navigate("privacy")}
          onDisclaimer={() => navigate("disclaimer")}
          onFaq={() => navigate("faq")}
        />
      </>
    );
  }

  if (page === "disclaimer") {
    return (
      <>
        <Disclaimer onNavigate={navigate} />
        <Footer
          onHome={() => navigate("home")}
          onAbout={() => navigate("about")}
          onLeaderboard={() => navigate("leaderboard")}
          onPrivacy={() => navigate("privacy")}
          onDisclaimer={() => navigate("disclaimer")}
          onFaq={() => navigate("faq")}
        />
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
          // Signed in, the eyebrow states STATUS ("Signed In") rather than repeating
          // the title's "Account"; signed out it names the section. Kept as a string
          // either way so the shell's bordered tag never renders empty.
          tag={user ? "Signed In" : "Accounts"}
          title={user
            ? <>Your <span className="vs-word">Account</span></>
            : <>Join the <span className="vs-word">Arena</span></>}
          onNavigate={navigate}
          active={user ? "account" : "signup"}
        >
          <AuthPanel
            key={page + signupPresses}
            initialMode={page === "signup" ? "signup" : "signin"}
            onViewBattles={() => navigate("mybattles")}
          />
        </ComingSoon>
        <Footer
          onHome={() => navigate("home")}
          onAbout={() => navigate("about")}
          onLeaderboard={() => navigate("leaderboard")}
          onPrivacy={() => navigate("privacy")}
          onDisclaimer={() => navigate("disclaimer")}
          onFaq={() => navigate("faq")}
        />
      </>
    );
  }

  if (page === "categories") {
    return (
      <>
        <ComingSoon
          tag="Ranked Mode"
          title={<>Ranked <span className="vs-word">Mode</span></>}
          onNavigate={navigate}
          active="categories"
        >
          <div className="about-section">
            <p className="about-lead">Ranked Mode is coming soon.</p>
            <p>
              Battle other users head to head, climb the ranks, and prove your
              powerscaling. Every win moves you up the ladder; every upset shakes the
              standings.
            </p>
          </div>

          <div className="about-divider" />

          <div className="about-section">
            <h2 className="about-subtitle">What's Coming</h2>
            <ul className="leaderboard-list">
              <li>Head-to-head matches against other users</li>
              <li>A climbing rank and a global ladder</li>
              <li>Seasonal resets and placement battles</li>
            </ul>
            <p className="about-quiet">
              Not live yet - we're building it. For now, settle any debate in the Arena.
            </p>
          </div>
        </ComingSoon>
        <Footer
          onHome={() => navigate("home")}
          onAbout={() => navigate("about")}
          onLeaderboard={() => navigate("leaderboard")}
          onPrivacy={() => navigate("privacy")}
          onDisclaimer={() => navigate("disclaimer")}
          onFaq={() => navigate("faq")}
        />
      </>
    );
  }

  // "My Battles" is signed-in only: the branch is gated on `user`, so a logged-out
  // visitor (even one whose page state is stale) falls through to the normal app
  // instead of ever seeing the page.
  if (page === "mybattles" && user) {
    return (
      <>
        <MyBattles onNavigate={navigate} onOpenBattle={openSavedBattle} />
        <Footer
          onHome={() => navigate("home")}
          onAbout={() => navigate("about")}
          onLeaderboard={() => navigate("leaderboard")}
          onPrivacy={() => navigate("privacy")}
          onDisclaimer={() => navigate("disclaimer")}
          onFaq={() => navigate("faq")}
        />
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
      <SharedBattle
        battle={sharedBattle}
        battleId={sharedBattleId}
        onBackToArena={closeSharedBattle}
      />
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

      <div className="hero">
        <div className="hero-tag">Settle the debate</div>
        <h1>Who Would<br /><span className="vs-word">Win?</span></h1>
        <p className="hero-sub">
          Pick any two fictional characters from any universe.
          Every verdict is weighed against feats, powerscaling, and lore.
        </p>

        <WhatsNew />

        {/* Matchup spotlight: a wide cinematic band below the hero title. < > change the
            matchup; tapping the band shows its STORED verdict via the loadPreset BattleArena
            registered on loadPresetRef. Auto-advances every 5s (paused on hover). */}
        <div
          className="spotlight"
          onMouseEnter={() => setPresetPaused(true)}
          onMouseLeave={() => setPresetPaused(false)}
        >
          <button type="button" className="spotlight-arrow left" onClick={prevPreset} aria-label="Previous matchup">{"<"}</button>
          <button
            type="button"
            className="spotlight-band"
            onClick={() => { const p = PRESETS[presetIndex]; if (loadPresetRef.current) loadPresetRef.current(p); }}
            aria-label={"Show verdict: " + PRESETS[presetIndex].label}
          >
            <PresetImg key={PRESETS[presetIndex].id + "-1"} src={PRESETS[presetIndex].image1} side="left" pos={PRESETS[presetIndex].leftPos} scale={PRESETS[presetIndex].leftScale} />
            <PresetImg key={PRESETS[presetIndex].id + "-2"} src={PRESETS[presetIndex].image2} side="right" pos={PRESETS[presetIndex].rightPos} scale={PRESETS[presetIndex].rightScale} />
            <span className="spotlight-vs">VS</span>
            <div className="spotlight-caption">
              <span className="spotlight-title">{PRESETS[presetIndex].label}</span>
              <span className="spotlight-hint">Tap to see the verdict</span>
            </div>
          </button>
          <button type="button" className="spotlight-arrow right" onClick={nextPreset} aria-label="Next matchup">{">"}</button>
        </div>
      </div>

      <BattleArena
        f1={f1} setF1={setF1} f2={f2} setF2={setF2}
        u1={u1} setU1={setU1} u2={u2} setU2={setU2}
        override1={override1} setOverride1={setOverride1}
        override2={override2} setOverride2={setOverride2}
        claims1={claims1} setClaims1={setClaims1}
        claims2={claims2} setClaims2={setClaims2}
        draft1={draft1} setDraft1={setDraft1}
        draft2={draft2} setDraft2={setDraft2}
        battleType={battleType} setBattleType={setBattleType}
        location={location} setLocation={setLocation}
        power={power} setPower={setPower}
        depth={depth} setDepth={setDepth}
        imgAdjust1={imgAdjust1} setImgAdjust1={setImgAdjust1}
        imgAdjust2={imgAdjust2} setImgAdjust2={setImgAdjust2}
        imgAdjusted1={imgAdjusted1} setImgAdjusted1={setImgAdjusted1}
        imgAdjusted2={imgAdjusted2} setImgAdjusted2={setImgAdjusted2}
        loadPresetRef={loadPresetRef}
      />

      <Footer
        onHome={() => navigate("home")}
        onAbout={() => navigate("about")}
        onLeaderboard={() => navigate("leaderboard")}
        onPrivacy={() => navigate("privacy")}
        onDisclaimer={() => navigate("disclaimer")}
        onFaq={() => navigate("faq")}
      />
    </div>
  );
}