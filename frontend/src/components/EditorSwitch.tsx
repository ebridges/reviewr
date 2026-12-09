import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { EditorIcon, editorLabel } from "./Brand";

/** Which editor files open in. The same choice as Settings → Editors; icons only,
 *  with each editor's name in its tooltip. Hidden when only one editor is set up. */
export function EditorSwitch() {
  const qc = useQueryClient();
  const config = useQuery({ queryKey: ["config"], queryFn: api.config, staleTime: 60_000 });
  const change = useMutation({
    mutationFn: api.setEditor,
    onSuccess: (d) => { qc.setQueryData(["config"], d); qc.invalidateQueries({ queryKey: ["settings"] }); },
  });
  const d = config.data;
  if (!d || d.editors.length < 2) return null;
  return (
    <div className="ai-switch small" role="radiogroup" aria-label="Editor"
      title={change.error ? (change.error as Error).message : undefined}>
      {d.editors.map((e) => {
        const on = d.default_editor === e;
        return (
          <button key={e} role="radio" aria-checked={on} aria-label={editorLabel(e)} className={`ai-opt icon-only${on ? " on" : ""}`}
            disabled={change.isPending} title={on ? `Files open in ${editorLabel(e)}` : `Open files in ${editorLabel(e)}`}
            onClick={() => !on && change.mutate(e)}>
            <EditorIcon editor={e} size={16} />
          </button>
        );
      })}
    </div>
  );
}
