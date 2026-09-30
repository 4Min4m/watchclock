import type { CastMember } from "@/lib/types";

export function CastRow({ cast }: { cast: CastMember[] }) {
  return (
    <div>
      <div className="mb-3 text-[11px] font-medium uppercase tracking-widest text-muted-foreground">
        Cast
      </div>
      <div className="no-scrollbar -mx-6 flex gap-4 overflow-x-auto px-6 pb-1 md:-mx-10 md:px-10">
        {cast.map((c) => (
          <div key={c.name} className="w-20 shrink-0 text-center">
            {c.profile_path ? (
              <img
                src={c.profile_path}
                alt={c.name}
                className="mx-auto h-20 w-20 rounded-full border border-border object-cover"
              />
            ) : (
              <div className="mx-auto grid h-20 w-20 place-items-center rounded-full border border-border bg-muted text-xs font-bold uppercase text-muted-foreground">
                {c.name.slice(0, 2)}
              </div>
            )}
            <div className="mt-2 truncate text-xs font-medium" title={c.name}>
              {c.name}
            </div>
            <div className="truncate text-[10px] text-muted-foreground" title={c.character}>
              {c.character}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
