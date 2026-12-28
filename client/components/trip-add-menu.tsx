import { Plus } from "lucide-react";

interface TripAddMenuProps {
    visible: boolean;
    onAddTrip: () => void;
}

export default function TripAddMenu({ visible, onAddTrip }: TripAddMenuProps) {
    if (!visible) return null;

    return (
        <button
            type="button"
            onClick={onAddTrip}
            data-spotlight="add-trip"
            className="absolute bottom-4 left-4 z-[1000] flex h-12 items-center gap-2 rounded-full bg-primary pl-4 pr-5 text-sm font-semibold text-primary-foreground shadow-xl shadow-primary/25 transition-[box-shadow,transform] duration-200 hover:scale-[1.02] hover:shadow-2xl hover:shadow-primary/30"
        >
            <Plus className="h-5 w-5" aria-hidden="true" />
            Add trip
        </button>
    );
}
