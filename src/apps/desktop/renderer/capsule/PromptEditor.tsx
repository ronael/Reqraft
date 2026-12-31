import { useState } from "react";

interface PromptEditorProps {
  value: string;
  label: string;
  readOnly: boolean;
  onChange(text: string): void;
  onEditingChange(editing: boolean): void;
}

/** Les lignes vides avant et après le texte, telles qu'elles sont. */
function blankEdges(text: string): { before: string; after: string } {
  const body = text.trimEnd();
  const indent = body.slice(0, body.length - body.trimStart().length);
  return {
    before: indent.slice(0, indent.lastIndexOf("\n") + 1),
    after: text.slice(body.length),
  };
}

/**
 * Le prompt de départ, modifiable sans changer l'apparence de la ligne « avant ».
 *
 * Un paragraphe sélectionné emporte souvent son saut de ligne, qui ouvrait ici
 * une ligne vide. Les lignes vides autour du texte sont donc mises de côté à
 * l'arrivée, et rendues avec lui ; celles que l'on tape ensuite se voient.
 */
export function PromptEditor(props: Readonly<PromptEditorProps>): React.JSX.Element {
  const [{ before, after }] = useState(() => blankEdges(props.value));
  const shown = props.value.slice(before.length, props.value.length - after.length);
  return (
    <div className="capsule-source-editor" data-replicated-value={shown}>
      <textarea
        className="capsule-source-input"
        aria-label={props.label}
        title={props.label}
        value={shown}
        readOnly={props.readOnly}
        rows={1}
        spellCheck={false}
        onChange={(event) => {
          props.onChange(before + event.target.value + after);
        }}
        onFocus={() => {
          props.onEditingChange(true);
        }}
        onBlur={() => {
          props.onEditingChange(false);
        }}
      />
    </div>
  );
}
