import { recentShown, type Od, type PlannerStore } from "../core/planner";

type Props = {
  store: PlannerStore;
  name(id: string): string;
  /** open a favourite: sets From and To */
  onOpen(od: Od): void;
  onRemove(a: string, b: string): void;
  /** a recent search: star it (it moves to the favourites) or remove it from the history */
  onStar(od: Od): void;
  onForget(od: Od): void;
};

/** Stage 2: the starred searches, then the latest ones. Tapping one is the same as picking its two stations; ★
 *  removes a favourite, ☆ stars a recent search, × removes it from the history. */
export function Favorites({ store, name, onOpen, onRemove, onStar, onForget }: Props) {
  const recent = recentShown(store);
  return (
    <div className="favorites">
      <h2>Favourites</h2>
      {store.saved.length === 0 && <p className="hint">No favourites yet. Star a search on the trips screen.</p>}
      <ul>
        {store.saved.map((s) => (
          <li key={s.a + "|" + s.b}>
            <button className="fav" onClick={() => onOpen({ from: s.a, to: s.b })}>
              <span>{name(s.a)}</span><span className="m">⇄</span><span>{name(s.b)}</span>
            </button>
            <button className="icon unstar" aria-label={`Remove ${name(s.a)} – ${name(s.b)} from favourites`} title="Remove from favourites"
              onClick={() => onRemove(s.a, s.b)}>★</button>
          </li>
        ))}
      </ul>
      {recent.length > 0 && (
        <>
          <h2>Recent</h2>
          <ul>
            {recent.map((r) => (
              <li key={r.from + ">" + r.to}>
                <button className="fav" onClick={() => onOpen(r)}>
                  <span>{name(r.from)}</span><span className="m">→</span><span>{name(r.to)}</span>
                </button>
                <button className="icon star" aria-label={`Add ${name(r.from)} – ${name(r.to)} to favourites`} title="Add to favourites"
                  onClick={() => onStar(r)}>☆</button>
                <button className="icon forget" aria-label={`Remove ${name(r.from)} → ${name(r.to)} from recent searches`} title="Remove"
                  onClick={() => onForget(r)}>✕</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
