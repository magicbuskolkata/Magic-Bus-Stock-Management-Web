import type { StockStatus } from '../utils/stockEngine';

interface ItemVisualPreviewProps {
  itemName: string;
  categoryName?: string;
  itemCode?: string;
  className?: string;
}

/**
 * Renders a crisp, isolated studio-style vector illustration matched to
 * Magic Bus inventory items and categories so catalog cards always load
 * instantaneously with zero broken image dependencies.
 */
export function ItemVisualPreview({
  itemName,
  categoryName = '',
  className = 'h-28 w-28',
}: ItemVisualPreviewProps) {
  const key = `${itemName} ${categoryName}`.toLowerCase();

  // 1. T-Shirt / Jersey / Community Kit
  if (key.includes('t-shirt') || key.includes('tshirt') || key.includes('jersey') || key.includes('shirt')) {
    const isJersey = key.includes('jersey');
    const primary = isJersey ? '#1D4ED8' : '#2563EB';
    const shade = isJersey ? '#1E3A8A' : '#1D4ED8';
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="89" rx="34" ry="5" fill="#CBD5E1" opacity="0.45" />
        <path
          d="M38 18 L48 14 C52 21 68 21 72 14 L82 18 L102 32 L92 48 L80 42 L80 84 C80 86 78 88 75 88 L45 88 C42 88 40 86 40 84 L40 42 L28 48 L18 32 Z"
          fill={primary}
          stroke="#1E293B"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M48 14 C52 23 68 23 72 14 C69 17 65 19 60 19 C55 19 51 17 48 14 Z"
          fill="#F8FAFC"
          stroke="#1E293B"
          strokeWidth="1.5"
        />
        <path d="M40 42 L40 84 L48 84 L48 40 Z" fill={shade} opacity="0.25" />
        {isJersey ? (
          <>
            <rect x="52" y="34" width="16" height="4" rx="1" fill="#FBBF24" />
            <text
              x="60"
              y="62"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="20"
              fontWeight="800"
              fontFamily="sans-serif"
            >
              10
            </text>
          </>
        ) : (
          <path d="M49 46 H71 M53 53 H67" stroke="#DBEAFE" strokeWidth="2.5" strokeLinecap="round" />
        )}
      </svg>
    );
  }

  // 2. Track Suit / Lower / Apparel Pants
  if (key.includes('track') || key.includes('lower') || key.includes('pant')) {
    const isTrackSuit = key.includes('track');
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="90" rx="30" ry="4.5" fill="#CBD5E1" opacity="0.45" />
        {isTrackSuit ? (
          <g>
            <path
              d="M36 16 L49 12 L60 22 L71 12 L84 16 L98 34 L88 44 L78 36 L78 82 L42 82 L42 36 L32 44 L22 34 Z"
              fill="#0F766E"
              stroke="#1E293B"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <line x1="60" y1="22" x2="60" y2="82" stroke="#F8FAFC" strokeWidth="2" />
            <path d="M42 48 H78" stroke="#5EEAD4" strokeWidth="3" />
          </g>
        ) : (
          <g>
            <path
              d="M40 16 H80 L84 85 H66 L60 44 L54 85 H36 Z"
              fill="#334155"
              stroke="#0F172A"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <rect x="40" y="16" width="40" height="7" fill="#1E293B" rx="1.5" />
            <line x1="40" y1="26" x2="38" y2="82" stroke="#60A5FA" strokeWidth="2.5" />
            <line x1="80" y1="26" x2="82" y2="82" stroke="#60A5FA" strokeWidth="2.5" />
          </g>
        )}
      </svg>
    );
  }

  // 3. Shoes / Studs / Footwear
  if (key.includes('shoe') || key.includes('stud') || key.includes('boot')) {
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="83" rx="40" ry="5" fill="#CBD5E1" opacity="0.5" />
        <path
          d="M22 68 L24 44 L38 40 L48 52 C57 54 68 50 75 56 L96 63 C101 65 102 72 96 74 L24 74 C21 74 20 71 22 68 Z"
          fill="#1E3A8A"
          stroke="#0F172A"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path d="M22 70 H99 V76 C99 77 97 78 95 78 H25 C22 78 21 75 22 70 Z" fill="#FFFFFF" stroke="#0F172A" strokeWidth="1.8" />
        <path d="M48 52 L58 60 M54 48 L64 56" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
        <path d="M32 62 L52 62 L64 68" stroke="#60A5FA" strokeWidth="3" strokeLinecap="round" fill="none" />
      </svg>
    );
  }

  // 4. Socks / Shocks
  if (key.includes('sock') || key.includes('shock')) {
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="87" rx="30" ry="4.5" fill="#CBD5E1" opacity="0.45" />
        <path
          d="M42 16 H64 V58 L82 69 C87 72 86 81 79 82 L44 82 C39 82 38 78 40 72 L42 60 Z"
          fill="#FFFFFF"
          stroke="#1E293B"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <rect x="42" y="22" width="22" height="5" fill="#1D4ED8" />
        <rect x="42" y="30" width="22" height="3" fill="#EF4444" />
        <path d="M68 62 C78 65 84 72 80 82" fill="#E2E8F0" opacity="0.7" />
      </svg>
    );
  }

  // 5. Football / Handball / Beachball
  if (key.includes('football') || key.includes('handball') || key.includes('beachball') || key.includes('ball')) {
    const isBeach = key.includes('beach');
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="86" rx="28" ry="5" fill="#CBD5E1" opacity="0.55" />
        <circle
          cx="60"
          cy="48"
          r="32"
          fill={isBeach ? '#FEF08A' : '#FFFFFF'}
          stroke="#0F172A"
          strokeWidth="2.2"
        />
        {isBeach ? (
          <>
            <path d="M60 16 C42 28 42 68 60 80 C44 80 28 66 28 48 C28 30 44 16 60 16 Z" fill="#EF4444" opacity="0.88" />
            <path d="M60 16 C78 28 78 68 60 80 C76 80 92 66 92 48 C92 30 76 16 60 16 Z" fill="#2563EB" opacity="0.88" />
            <circle cx="60" cy="48" r="32" fill="none" stroke="#0F172A" strokeWidth="2" />
          </>
        ) : (
          <>
            <polygon points="60,35 72,44 67,58 53,58 48,44" fill="#1E293B" />
            <path
              d="M60 35 V17 M72 44 L88 38 M67 58 L78 73 M53 58 L42 73 M48 44 L32 38"
              stroke="#1E293B"
              strokeWidth="2"
            />
            <polygon points="60,16 68,21 52,21" fill="#1E293B" />
            <polygon points="32,38 29,48 37,55" fill="#1E293B" />
            <polygon points="88,38 91,48 83,55" fill="#1E293B" />
          </>
        )}
      </svg>
    );
  }

  // 6. Cones / Markers
  if (key.includes('cone') || key.includes('marker')) {
    const isMarker = key.includes('marker');
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="86" rx="34" ry="5" fill="#CBD5E1" opacity="0.5" />
        {isMarker ? (
          <g>
            <ellipse cx="46" cy="70" rx="22" ry="7" fill="#EA580C" stroke="#1E293B" strokeWidth="2" />
            <ellipse cx="46" cy="64" rx="14" ry="4.5" fill="#FB923C" stroke="#1E293B" strokeWidth="1.5" />
            <ellipse cx="76" cy="58" rx="22" ry="7" fill="#2563EB" stroke="#1E293B" strokeWidth="2" />
            <ellipse cx="76" cy="52" rx="14" ry="4.5" fill="#60A5FA" stroke="#1E293B" strokeWidth="1.5" />
          </g>
        ) : (
          <g>
            <rect x="28" y="75" width="64" height="9" rx="3" fill="#EA580C" stroke="#1E293B" strokeWidth="2" />
            <path
              d="M38 75 L54 20 C55 17 65 17 66 20 L82 75 Z"
              fill="#F97316"
              stroke="#1E293B"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path d="M46 48 H74 L77 58 H43 Z" fill="#FFFFFF" stroke="#1E293B" strokeWidth="1.2" />
          </g>
        )}
      </svg>
    );
  }

  // 7. First Aid Kit
  if (key.includes('first aid') || key.includes('medical') || key.includes('aid')) {
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="87" rx="36" ry="5" fill="#CBD5E1" opacity="0.5" />
        <path
          d="M46 27 V20 C46 17 48 15 51 15 H69 C72 15 74 17 74 20 V27"
          fill="none"
          stroke="#1E293B"
          strokeWidth="3.5"
        />
        <rect
          x="22"
          y="27"
          width="76"
          height="55"
          rx="8"
          fill="#FFFFFF"
          stroke="#1E293B"
          strokeWidth="2.2"
        />
        <rect x="22" y="27" width="76" height="14" rx="6" fill="#DC2626" />
        <rect x="54" y="47" width="12" height="26" rx="2" fill="#DC2626" />
        <rect x="47" y="54" width="26" height="12" rx="2" fill="#DC2626" />
      </svg>
    );
  }

  // 8. Kit Bag / Backpack / Community Kit
  if (key.includes('bag') || key.includes('connet') || key.includes('connect') || key.includes('kit')) {
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="87" rx="34" ry="5" fill="#CBD5E1" opacity="0.5" />
        <path d="M46 24 V17 C46 14 74 14 74 17 V24" fill="none" stroke="#1E293B" strokeWidth="3" />
        <rect x="25" y="24" width="70" height="58" rx="10" fill="#1E3A8A" stroke="#0F172A" strokeWidth="2.2" />
        <rect x="33" y="45" width="54" height="27" rx="5" fill="#2563EB" stroke="#0F172A" strokeWidth="1.5" />
        <line x1="33" y1="36" x2="87" y2="36" stroke="#93C5FD" strokeWidth="2.5" strokeLinecap="round" />
        <rect x="55" y="53" width="10" height="5" rx="1.5" fill="#FBBF24" />
      </svg>
    );
  }

  // 9. Pump (Hand / Foot)
  if (key.includes('pump')) {
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="87" rx="32" ry="4.5" fill="#CBD5E1" opacity="0.5" />
        <rect x="36" y="77" width="48" height="7" rx="2" fill="#334155" stroke="#0F172A" strokeWidth="1.8" />
        <rect x="53" y="28" width="14" height="49" rx="2" fill="#2563EB" stroke="#0F172A" strokeWidth="2" />
        <line x1="60" y1="16" x2="60" y2="28" stroke="#64748B" strokeWidth="4" />
        <rect x="42" y="13" width="36" height="6" rx="3" fill="#0F172A" />
        <path d="M67 70 Q86 70 84 44" fill="none" stroke="#475569" strokeWidth="3" strokeLinecap="round" />
      </svg>
    );
  }

  // 10. Skipping Rope / Hula Hoop / Frisbee
  if (key.includes('rope') || key.includes('hoop') || key.includes('frisbee')) {
    if (key.includes('hoop') || key.includes('frisbee')) {
      const isFrisbee = key.includes('frisbee');
      return (
        <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
          <ellipse cx="60" cy="85" rx="34" ry="5" fill="#CBD5E1" opacity="0.45" />
          {isFrisbee ? (
            <g>
              <ellipse cx="60" cy="54" rx="38" ry="15" fill="#2563EB" stroke="#0F172A" strokeWidth="2.2" />
              <ellipse cx="60" cy="51" rx="28" ry="9" fill="#60A5FA" stroke="#1E3A8A" strokeWidth="1.5" />
            </g>
          ) : (
            <g>
              <circle cx="60" cy="49" r="30" fill="none" stroke="#EC4899" strokeWidth="8" />
              <circle cx="60" cy="49" r="30" fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeDasharray="10 10" />
            </g>
          )}
        </svg>
      );
    }
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="86" rx="30" ry="4.5" fill="#CBD5E1" opacity="0.45" />
        <path
          d="M35 28 C25 78 95 78 85 28"
          fill="none"
          stroke="#1D4ED8"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <rect x="29" y="16" width="10" height="22" rx="4" fill="#EF4444" stroke="#0F172A" strokeWidth="1.8" />
        <rect x="81" y="16" width="10" height="22" rx="4" fill="#EF4444" stroke="#0F172A" strokeWidth="1.8" />
      </svg>
    );
  }

  // 11. Shinguard / Gloves / Protective Gear
  if (key.includes('shin') || key.includes('glov')) {
    return (
      <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
        <ellipse cx="60" cy="87" rx="30" ry="4.5" fill="#CBD5E1" opacity="0.45" />
        <path
          d="M42 20 C42 16 78 16 78 20 L74 75 C73 81 47 81 46 75 Z"
          fill="#1E3A8A"
          stroke="#0F172A"
          strokeWidth="2"
        />
        <rect x="44" y="34" width="32" height="7" rx="2" fill="#60A5FA" />
        <rect x="46" y="56" width="28" height="7" rx="2" fill="#60A5FA" />
      </svg>
    );
  }

  // Default Clean Warehouse Box / Crate Illustration
  return (
    <svg viewBox="0 0 120 100" className={className} aria-hidden="true">
      <ellipse cx="60" cy="87" rx="34" ry="5" fill="#CBD5E1" opacity="0.5" />
      <polygon points="60,16 94,32 60,48 26,32" fill="#E2E8F0" stroke="#1E293B" strokeWidth="2" strokeLinejoin="round" />
      <polygon points="26,32 60,48 60,82 26,66" fill="#CBD5E1" stroke="#1E293B" strokeWidth="2" strokeLinejoin="round" />
      <polygon points="94,32 60,48 60,82 94,66" fill="#94A3B8" stroke="#1E293B" strokeWidth="2" strokeLinejoin="round" />
      <line x1="43" y1="24" x2="77" y2="40" stroke="#2563EB" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function StockLevelTag({ status }: { status: StockStatus | 'In Stock' }) {
  const displayLabel = status === 'Healthy' ? 'In Stock' : status;
  const styles =
    displayLabel === 'In Stock'
      ? 'bg-[#16A34A] text-white'
      : displayLabel === 'Low Stock'
        ? 'bg-[#DC2626] text-white'
        : 'bg-[#64748B] text-white';

  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold tracking-wide ${styles}`}
    >
      {displayLabel}
    </span>
  );
}
