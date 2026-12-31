/**
 * La barre de titre que la fenêtre dessine elle-même, sous macOS seulement.
 *
 * macOS ouvre les Réglages et la configuration en `hiddenInset` : les feux de
 * la fenêtre flottent sur cette barre, à la place de son premier tiers vide.
 * Windows et Linux gardent leur barre native, et la doubler affichait sous le
 * vrai titre un faux titre Mac, avec un trou à l'endroit des feux.
 */
export function WindowTitleBar(
  props: Readonly<{ children?: React.ReactNode }>,
): React.JSX.Element | null {
  if (window.reqraft.platform !== "darwin") return null;
  return (
    <div className="settings-titlebar">
      <div className="settings-titlebar-spacer" aria-hidden />
      <div className="settings-title">Reqraft</div>
      {props.children}
    </div>
  );
}
