import { useGT } from "gt-react";
import { useState } from "react";

import { ImageAnnotationOverlay } from "~/components/chat/ImageAnnotationOverlay";
import { ZoomableImage } from "~/components/chat/ZoomableImage";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";

export interface Drawing {
  readonly file: File;
  /** An object URL of the file, which whoever opened the dialog releases. */
  readonly src: string;
}

/** The chat's drawing tools, opened straight on a picture or on a frame of a video. */
export function DrawDialog({
  drawing,
  onSave,
  onClose,
}: {
  drawing: Drawing;
  onSave: (edited: File) => Promise<void>;
  onClose: () => void;
}) {
  const gt = useGT();
  const { file, src } = drawing;
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (saving || details.reason === "outside-press") details.cancel();
        else onClose();
      }}
    >
      <DialogPopup
        variant="media"
        mediaControlsPlacement="inside"
        showCloseButton={false}
        bottomStickOnMobile={false}
        className="row-start-1 h-full max-h-[92vh] w-[92vw] max-w-[92vw] items-center justify-center overflow-visible [--media-height:calc(92vh-120px)] [--media-width:92vw]"
      >
        <DialogTitle className="sr-only">{gt`Draw on ${{ name: file.name }}`}</DialogTitle>
        <ZoomableImage
          src={src}
          name={file.name}
          mimeType={file.type}
          onError={onClose}
          overlay={
            <ImageAnnotationOverlay
              target={{
                file,
                name: file.name,
                mimeType: file.type,
                save: async (edited) => {
                  await onSave(edited);
                  return { src, file: edited };
                },
              }}
              onStatusChange={(status) => setSaving(status.saving)}
              onSaved={onClose}
              onExit={onClose}
            />
          }
        />
      </DialogPopup>
    </Dialog>
  );
}
