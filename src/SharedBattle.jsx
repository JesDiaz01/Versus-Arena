// src/SharedBattle.jsx
// A saved battle, opened from its share link or from My Battles: the same stage and verdict
// the arena shows, with the pictures looked up again from the fighters' names.
import { ArrowLeft } from "lucide-react";
import NavBar from "./NavBar";
import FightStage, { StageName } from "./FightStage";
import VerdictPanel from "./VerdictPanel";
import ShareButton from "./ShareButton";
import { useCharacterImage } from "./useCharacterImage";
import { seamPosition, sideScores, winnerSide } from "./verdict";
import "./arena.css";

const text = (value) => (typeof value === "string" ? value : "");
const list = (value) => (Array.isArray(value) ? value : []);

// battleId is the share id. It is passed in because GET /api/get-battle returns only
// { battle_data, result }, not the id itself.
export default function SharedBattle({ battle, battleId, fromHistory, onNavigate, onClose, onEdit }) {
  const data = battle.battle_data || {};
  const result = battle.result || {};
  const names = [text(data.f1), text(data.f2)];
  const universes = [text(data.u1), text(data.u2)];
  const feats = [list(data.claims1), list(data.claims2)];
  const pictures = [
    useCharacterImage(names[0], universes[0], null),
    useCharacterImage(names[1], universes[1], null),
  ];

  const winner = winnerSide(result, names[0], names[1]);
  const scores = sideScores(result, winner);
  const half = (i) => ({
    image: pictures[i].imageUrl,
    content: <StageName name={names[i]} universe={universes[i]} score={scores ? scores[i + 1] : undefined} />,
  });

  return (
    <div className="page">
      <NavBar onNavigate={onNavigate} />
      <main className="arena shared">
        {fromHistory && (
          <button type="button" className="link-btn shared-back" onClick={onClose}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to My Battles
          </button>
        )}
        <FightStage one={half(0)} two={half(1)} split={seamPosition(scores)} winner={winner} />
        <VerdictPanel
          result={result}
          names={names}
          feats={feats.flat()}
          settings={[data.battleType, data.location, data.power, data.depth]}
          actions={(
            <>
              {battleId && <ShareButton battleId={battleId} />}
              <button type="button" className="link-btn" onClick={() => onEdit(data)}>
                Edit and rerun
              </button>
            </>
          )}
        />
      </main>
    </div>
  );
}
