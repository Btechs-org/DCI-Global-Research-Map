import { X, ExternalLink, Search } from "lucide-react";
import { useEffect, useState } from "react";
import type { Entity } from "@shared/entity.types";

interface EntityDetailModalProps {
  entity: Entity | null;
  onClose: () => void;
  onReadMore?: () => void;
}

export default function EntityDetailModal({
  entity,
  onClose,
  onReadMore,
}: EntityDetailModalProps) {
  const [displayEntity, setDisplayEntity] = useState<Entity | null>(entity);
  const [isSlidingOut, setIsSlidingOut] = useState(false);
  const [isSlidingIn, setIsSlidingIn] = useState(false);

  useEffect(() => {
    if (!entity) {
      // If entity is null, slide out and clear
      setIsSlidingOut(true);
      setTimeout(() => {
        setDisplayEntity(null);
        setIsSlidingOut(false);
        setIsSlidingIn(false);
      }, 350); // Half of 700ms animation
      return;
    }

    if (displayEntity && displayEntity.id !== entity.id) {
      // Entity changed - slide out to the right first
      setIsSlidingOut(true);
      setIsSlidingIn(false);
      
      // After slide out completes (350ms), update entity and slide in from right
      setTimeout(() => {
        setDisplayEntity(entity);
        setIsSlidingOut(false);
        // Start from off-screen right, then animate in
        setIsSlidingIn(true);
        
        // Reset slide-in state after animation completes
        setTimeout(() => {
          setIsSlidingIn(false);
        }, 700);
      }, 350); // Half of 700ms animation duration
    } else if (!displayEntity && entity) {
      // First time showing entity - slide in from right
      setDisplayEntity(entity);
      setIsSlidingIn(true);
      setIsSlidingOut(false);
      
      setTimeout(() => {
        setIsSlidingIn(false);
      }, 700);
    }
  }, [entity, displayEntity]);

  if (!displayEntity) return null;

  const formatDate = () => {
    const now = new Date();
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    const day = days[now.getDay()];
    const date = now.getDate();
    const month = months[now.getMonth()];
    const year = now.getFullYear();
    const hours = String(now.getUTCHours()).padStart(2, "0");
    const minutes = String(now.getUTCMinutes()).padStart(2, "0");
    return `Updated ${hours}:${minutes} UTC ${day} ${date} ${month} ${year}`;
  };

  const getAnimationClasses = () => {
    if (isSlidingOut) {
      // Slide out to the right (off-screen)
      return "translate-x-full opacity-0";
    }
    if (isSlidingIn) {
      // Slide in from the right (starts off-screen right, animates to position)
      return "translate-x-0 opacity-100";
    }
    // Normal state
    return "translate-x-0 opacity-100";
  };

  return (
    // One panel, two shapes: full-screen sheet on phones, 420px rail that
    // slides in from the right on tablet and up. Mobile mirrors the researcher
    // panel's geometry (w-full, /95 background, no left border) so the two read
    // as the same object.
    <div
      className={`fixed inset-0 w-full h-full z-[1800] bg-[#0a0e1a]/95 md:absolute md:inset-auto md:right-0 md:top-0 md:h-full md:w-[420px] md:z-[1500] md:bg-[#0a0e1a]/70 md:border-l md:border-[#1a1f2e] backdrop-blur-md overflow-y-auto overscroll-contain pointer-events-auto ${
        isSlidingIn 
          ? 'animate-[slideInFromRight_0.7s_ease-in-out_forwards]' 
          : isSlidingOut 
            ? 'transition-all duration-700 ease-in-out translate-x-full opacity-0'
            : 'transition-all duration-700 ease-in-out translate-x-0 opacity-100'
      }`}
    >
        {/* Bottom padding clears the iOS home indicator on a full-screen sheet. */}
        <div className="p-4 md:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:pb-6">
          <div className="flex items-start justify-between mb-4">
            <div className="flex-1 pr-2 md:pr-0">
              <h1 className="text-white text-xl md:text-2xl font-bold uppercase mb-1.5">
                {displayEntity.name}
              </h1>
              <p className="text-white/80 text-xs mb-0.5">{displayEntity.country}</p>
              <p className="text-white/60 text-[10px]">{formatDate()}</p>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="text-white/60 hover:text-white transition-colors p-2 -mr-2 -mt-2 md:p-1.5 md:-mr-1.5 md:-mt-1.5 shrink-0 touch-target"
            >
              <X className="h-5 w-5 md:h-4 md:w-4" />
            </button>
          </div>

          <div className="mb-4">
            <p className="text-white/90 text-sm md:text-xs leading-relaxed whitespace-pre-line mb-2">
              {displayEntity.description}
            </p>
            {onReadMore && (
              <button
                onClick={onReadMore}
                className="text-white hover:text-[#22c55e] transition-colors text-sm md:text-xs flex items-center gap-1 touch-target"
              >
                READ MORE <ExternalLink className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="space-y-3 mb-4">
            {displayEntity.country && (
              <div>
                <p className="text-[#22c55e] text-[10px] font-semibold uppercase mb-0.5">
                  Technology Used In
                </p>
                <p className="text-white underline text-sm md:text-xs">{displayEntity.country}</p>
              </div>
            )}

            {displayEntity.type && (
              <div>
                <p className="text-[#22c55e] text-[10px] font-semibold uppercase mb-0.5">
                  Type
                </p>
                <p className="text-white underline text-sm md:text-xs">{displayEntity.type}</p>
              </div>
            )}

            {displayEntity.category && (
              <div>
                <p className="text-[#22c55e] text-[10px] font-semibold uppercase mb-0.5">
                  Category
                </p>
                <p className="text-white underline text-sm md:text-xs">{displayEntity.category}</p>
              </div>
            )}

            {displayEntity.riskLevel && (
              <div>
                <p className="text-[#22c55e] text-[10px] font-semibold uppercase mb-0.5">
                  Research Focus
                </p>
                <p className="text-white underline text-sm md:text-xs">{displayEntity.riskLevel}</p>
              </div>
            )}

            {displayEntity.headquarters && (
              <div>
                <p className="text-[#22c55e] text-[10px] font-semibold uppercase mb-0.5">
                  Headquarters
                </p>
                <p className="text-white underline text-sm md:text-xs">
                  {displayEntity.headquarters}
                </p>
              </div>
            )}

            {displayEntity.founded && (
              <div>
                <p className="text-[#22c55e] text-[10px] font-semibold uppercase mb-0.5">
                  Founded
                </p>
                <p className="text-white underline text-sm md:text-xs">{displayEntity.founded}</p>
              </div>
            )}

            {displayEntity.employees && (
              <div>
                <p className="text-[#22c55e] text-[10px] font-semibold uppercase mb-0.5">
                  Employees
                </p>
                <p className="text-white underline text-sm md:text-xs">{displayEntity.employees}</p>
              </div>
            )}
          </div>

          {displayEntity.tags && displayEntity.tags.length > 0 && (
            <div className="mb-4">
              <p className="text-[#22c55e] text-[10px] font-semibold uppercase mb-2">
                TAGS
              </p>
              <div className="flex flex-wrap gap-1.5">
                {displayEntity.tags.map((tag, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-1 md:py-0.5 bg-[#141824] border border-[#1a1f2e] text-white/80 text-xs md:text-[10px] rounded"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}

          {displayEntity.sourceLinks && displayEntity.sourceLinks.length > 0 && (
            <div className="mb-4">
              {/* break-all on the links below: source URLs are long, and a
                  420px rail hides the overflow where a 360px phone cannot. */}
              <p className="text-[#22c55e] text-[10px] font-semibold uppercase mb-2">
                SOURCES
              </p>
              <div className="space-y-1.5">
                {displayEntity.sourceLinks.map((link, idx) => (
                  <a
                    key={idx}
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block text-white/80 hover:text-[#22c55e] text-sm md:text-xs underline transition-colors break-all py-0.5 touch-target"
                  >
                    {link}
                  </a>
                ))}
              </div>
            </div>
          )}

          <button
            onClick={() => {
              window.location.href = `/entity/${displayEntity.slug ?? displayEntity.id}`;
            }}
            className="w-full bg-[#22c55e] hover:bg-[#16a34a] text-white font-semibold uppercase text-sm md:text-xs px-4 py-3 md:py-2.5 rounded transition-colors flex items-center justify-center gap-2 touch-target"
          >
            <Search className="h-3.5 w-3.5" />
            DETAILED ANALYSIS
          </button>
        </div>
      </div>
  );
}

