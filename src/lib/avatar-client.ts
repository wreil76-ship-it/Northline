export const AVATAR_INPUT_LIMIT = 25 * 1024 * 1024;
const AVATAR_SIZE = 512;
export const AVATAR_NETWORK_MESSAGE =
  "The connection dropped while saving. Check whether your profile picture changed before trying again.";

export async function prepareAvatar(file: File): Promise<File> {
  if (file.size > AVATAR_INPUT_LIMIT) throw new Error("Choose a photo 25 MB or smaller.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Your browser couldn’t read that photo. Choose a JPEG, PNG, WebP, or GIF."));
      image.src = url;
    });

    const side = Math.min(image.naturalWidth, image.naturalHeight);
    if (side <= 0) throw new Error("That photo has no image data.");

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = AVATAR_SIZE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser couldn’t prepare the photo.");
    context.imageSmoothingQuality = "high";
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2,
      side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.9));
    if (!blob || !["image/webp", "image/png"].includes(blob.type)) {
      throw new Error("Your browser couldn’t prepare the photo. Try a smaller JPEG or PNG.");
    }
    return new File([blob], blob.type === "image/webp" ? "profile.webp" : "profile.png", { type: blob.type });
  } finally {
    URL.revokeObjectURL(url);
  }
}

// If the upload response was lost, check whether the save actually completed.
// Never resend a photo automatically, and never treat an HTTP rejection as success.
export async function saveAvatarOnce(
  upload: () => Promise<unknown>,
  getAvatarId: () => Promise<string | null>,
  previousId: string | null,
): Promise<void> {
  try {
    await upload();
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    let currentId: string | null = null;
    try { currentId = await getAvatarId(); } catch { /* Upload status is still unknown. */ }
    if (!currentId || currentId === previousId) throw new Error(AVATAR_NETWORK_MESSAGE);
  }
}
