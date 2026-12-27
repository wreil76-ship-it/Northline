"use client";

import type { Me } from "@/components/AppFrame";
import { Avatar } from "@/components/Avatar";

type Props = {
  me: Me;
  preview: string | null;
  removing?: boolean;
  busy: boolean;
  preparing: boolean;
  select: (file: File) => Promise<void>;
};

export function ProfilePictureFields({ me, preview, removing = false, busy, preparing, select }: Props) {
  return (
    <>
      <div className="row">
        <Avatar
          name={me.displayName}
          color={me.avatarColor}
          src={removing ? null : preview || me.avatarUrl}
          size={88}
          className="avatar-lg"
        />
        <div className="stack">
          <p className="small muted">Your photo is resized on this device before upload. Location data is not included in the saved image.</p>
          <label className="avatar-file-field">
            <span>{me.avatarUrl && !removing ? "Replace profile picture" : "Choose a profile picture"}</span>
            <input
              type="file"
              className="avatar-visible-file-input"
              accept="image/*"
              disabled={busy || preparing}
              onChange={(event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                if (file) void select(file).finally(() => { input.value = ""; });
              }}
            />
          </label>
          {preparing ? <p className="small muted" role="status">Preparing your photo…</p> : null}
        </div>
      </div>
      {preview && !removing ? (
        <p className="small muted">Preview of the photo you selected. Save it to use this picture on your profile.</p>
      ) : null}
    </>
  );
}
