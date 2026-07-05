import { useState } from "react";
import { motion } from "framer-motion";
import { Tv } from "lucide-react";
import { posterUrl } from "@/lib/supabase";

interface Props {
  path?: string | null;
  alt: string;
  className?: string;
}

export function PosterImage({ path, alt, className = "" }: Props) {
  const [loaded, setLoaded] = useState(false);
  const url = posterUrl(path);

  if (!url) {
    return (
      <div className={`grid place-items-center bg-muted text-muted-foreground ${className}`}>
        <Tv className="h-8 w-8 opacity-40" />
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden bg-muted ${className}`}>
      {!loaded && (
        <div className="absolute inset-0 animate-pulse bg-gradient-to-br from-muted to-muted/40" />
      )}
      <motion.img
        src={url}
        alt={alt}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        initial={{ opacity: 0 }}
        animate={{ opacity: loaded ? 1 : 0 }}
        transition={{ duration: 0.4 }}
        className="h-full w-full object-cover poster-hover"
      />
    </div>
  );
}