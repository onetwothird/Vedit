import { Link } from "react-router-dom";
import { useClipStore } from "../edit/edlStore";
import { t } from "../i18n/t";
import { syncStore, useSync } from "../sync/sync";

/** What sync has to say (a conflict copy, a project uploaded again) and edits that could not be saved after their clip
    was left, until dismissed. */
export default function SyncToasts() {
  const { toasts } = useSync();
  const lost = useClipStore((s) => s.lost);
  if (!toasts.length && !lost) return null;
  return (
    <div className="sync-toasts" role="status">
      {lost && (
        <p className="sync-toast">
          <span>
            {t("edit.lost", { msg: lost.message })}{" "}
            <Link to={`/p/${lost.pid}/edit/${lost.hid}`} onClick={() => useClipStore.getState().dismissLost()}>{t("edit.lost.open")}</Link>
          </span>
          <button type="button" className="secondary" onClick={() => useClipStore.getState().dismissLost()}>{t("sync.toast.dismiss")}</button>
        </p>
      )}
      {toasts.map((m) => (
        <p key={m.id} className="sync-toast">
          <span>{m.message}</span>
          <button type="button" className="secondary" onClick={() => syncStore.dismissToast(m.id)}>{t("sync.toast.dismiss")}</button>
        </p>
      ))}
    </div>
  );
}
