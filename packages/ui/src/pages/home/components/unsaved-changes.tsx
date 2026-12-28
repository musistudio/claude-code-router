import { useRef, useState } from "react";
import { Button, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, useAppText } from "../shared/index";

/** Drafts stay in their parent while the user decides whether to leave. */
export function useDraftClose(draft: unknown, onClose: () => void) {
  const serialized = JSON.stringify(draft);
  const initial = useRef(serialized);
  return useUnsavedChanges(serialized !== initial.current, onClose);
}

export function useUnsavedChanges(dirty: boolean, onClose: () => void) {
  const t = useAppText();
  const [confirming, setConfirming] = useState(false);
  const close = () => {
    if (!dirty) onClose();
    else setConfirming(true);
  };
  const keepEditing = () => setConfirming(false);
  const confirmation = confirming ? (
    <Dialog onOpenChange={(open) => !open && keepEditing()}>
      <DialogContent size="md">
        <DialogHeader><DialogTitle>{t("Unsaved changes")}</DialogTitle></DialogHeader>
        <DialogBody><p className="text-[13px] leading-relaxed text-muted-foreground">{t("Your changes have not been saved. Keep editing or discard them?")}</p></DialogBody>
        <DialogFooter>
          <Button onClick={keepEditing} type="button" variant="outline">{t("Keep editing")}</Button>
          <Button onClick={onClose} type="button" variant="destructive">{t("Discard changes")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ) : null;
  return { close, confirmation, keepEditing };
}
