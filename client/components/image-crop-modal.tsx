"use client";

import { useCallback, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";
import { Button } from "@/components/ui/button";
import Modal from "@/components/ui/modal";

function createImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () => resolve(image));
    image.addEventListener("error", (error) => reject(error));
    image.setAttribute("crossOrigin", "anonymous");
    image.src = url;
  });
}

async function getCroppedFile(
  imageSrc: string,
  pixelCrop: Area,
  fileName: string,
): Promise<File> {
  const image = await createImage(imageSrc);
  const canvas = document.createElement("canvas");
  const size = Math.max(pixelCrop.width, pixelCrop.height);
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not get canvas context");

  ctx.drawImage(
    image,
    pixelCrop.x,
    pixelCrop.y,
    pixelCrop.width,
    pixelCrop.height,
    (size - pixelCrop.width) / 2,
    (size - pixelCrop.height) / 2,
    pixelCrop.width,
    pixelCrop.height,
  );

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Failed to create blob"));
          return;
        }
        resolve(new File([blob], fileName, { type: "image/jpeg", lastModified: Date.now() }));
      },
      "image/jpeg",
      0.92,
    );
  });
}

interface ImageCropModalProps {
  file: File;
  onCrop: (croppedFile: File) => void;
  onCancel: () => void;
}

export default function ImageCropModal({ file, onCrop, onCancel }: ImageCropModalProps) {
  const [imageUrl] = useState(() => URL.createObjectURL(file));
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);
  const [isCropping, setIsCropping] = useState(false);

  const onCropComplete = useCallback((_croppedArea: Area, croppedPixels: Area) => {
    setCroppedAreaPixels(croppedPixels);
  }, []);

  const handleCrop = useCallback(async () => {
    if (!croppedAreaPixels) return;
    setIsCropping(true);
    try {
      const croppedFile = await getCroppedFile(imageUrl, croppedAreaPixels, file.name);
      onCrop(croppedFile);
    } finally {
      setIsCropping(false);
      URL.revokeObjectURL(imageUrl);
    }
  }, [croppedAreaPixels, imageUrl, file.name, onCrop]);

  const handleCancel = useCallback(() => {
    URL.revokeObjectURL(imageUrl);
    onCancel();
  }, [imageUrl, onCancel]);

  return (
    <Modal
      onClose={handleCancel}
      title="Crop to square"
      closeOnBackdrop={false}
      bodyClassName=""
      footer={
        <>
          <input
            type="range"
            min={1}
            max={3}
            step={0.1}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            aria-label="Zoom"
            className="mr-2 h-1.5 min-w-32 flex-1 cursor-pointer appearance-none rounded-full bg-secondary accent-primary"
          />
          <Button type="button" variant="ghost" onClick={handleCancel}>Cancel</Button>
          <Button type="button" onClick={() => void handleCrop()} disabled={isCropping}>{isCropping ? "Cropping…" : "Crop"}</Button>
        </>
      }
    >
        <div className="relative h-[340px] w-full bg-zinc-900">
          <Cropper
            image={imageUrl}
            crop={crop}
            zoom={zoom}
            aspect={1}
            onCropChange={setCrop}
            onZoomChange={setZoom}
            onCropComplete={onCropComplete}
          />
        </div>

    </Modal>
  );
}
