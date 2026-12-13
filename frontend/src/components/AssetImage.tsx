import { useState, type ReactNode } from "react";

interface AssetImageProps {
  src: string;
  alt: string;
  className?: string;
  fallback: ReactNode;
}

/**
 * Renders an image from /assets/ and falls back cleanly to a Lucide/SVG element
 * if the asset file is not yet available or fails to load.
 */
export function AssetImage({ src, alt, className = "", fallback }: AssetImageProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
