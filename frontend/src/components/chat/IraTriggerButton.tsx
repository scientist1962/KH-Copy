/**
 * Ira chat trigger button — pill shape with neural network icon + "Ask Ira" label.
 * Replaces the plain circle ChatBubbleLeftRightIcon button.
 */

import IraIcon from './IraIcon';

interface IraTriggerButtonProps {
    onClick: () => void;
    className?: string;
}

export default function IraTriggerButton({ onClick, className = '' }: IraTriggerButtonProps) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`group flex items-center bg-blue-600 hover:bg-blue-700 transition-all rounded-full shadow-lg hover:shadow-xl ${className}`}
            style={{ padding: '3px', paddingRight: '14px' }}
            title="Ask Ira"
        >
            <div className="w-10 h-10 rounded-full bg-gray-950 flex items-center justify-center flex-shrink-0 relative">
                {/* Pulsing ring */}
                <div className="absolute inset-0 rounded-full bg-blue-500/30 animate-ping" style={{ animationDuration: '3s' }} />
                <IraIcon size={22} color="#60a5fa" />
            </div>
            <span className="text-white text-sm font-semibold ml-2.5">Ask Ira</span>
        </button>
    );
}
