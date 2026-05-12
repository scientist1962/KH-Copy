/**
 * Ira neural network icon — used in chat trigger button and empty state.
 * SVG of a node graph with a central hub and 5 outer nodes.
 */

interface IraIconProps {
    size?: number;
    color?: string;  // stroke/fill color (default: currentColor)
    className?: string;
}

export default function IraIcon({ size = 20, color = 'currentColor', className }: IraIconProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 44 44"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className={className}
        >
            {/* Spokes from center */}
            <line x1="22" y1="22" x2="5"  y2="10" stroke={color} strokeWidth="1.8" />
            <line x1="22" y1="22" x2="39" y2="11" stroke={color} strokeWidth="1.8" />
            <line x1="22" y1="22" x2="40" y2="30" stroke={color} strokeWidth="1.8" />
            <line x1="22" y1="22" x2="22" y2="41" stroke={color} strokeWidth="1.8" />
            <line x1="22" y1="22" x2="4"  y2="32" stroke={color} strokeWidth="1.8" />
            {/* Connecting edges */}
            <line x1="5"  y1="10" x2="39" y2="11" stroke={color} strokeWidth="1.2" opacity="0.6" />
            <line x1="39" y1="11" x2="40" y2="30" stroke={color} strokeWidth="1.2" opacity="0.6" />
            {/* Outer nodes */}
            <rect x="2"  y="7"  width="6" height="6" fill={color} />
            <rect x="36" y="8"  width="6" height="6" fill={color} />
            <rect x="37" y="27" width="6" height="6" fill={color} opacity="0.7" />
            <rect x="19" y="38" width="6" height="6" fill={color} opacity="0.7" />
            <rect x="1"  y="29" width="6" height="6" fill={color} />
            {/* Center hub */}
            <circle cx="22" cy="22" r="5" fill={color} />
        </svg>
    );
}
