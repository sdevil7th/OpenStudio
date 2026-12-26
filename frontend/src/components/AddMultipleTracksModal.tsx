import { useEffect, useState } from "react";
import { Button, Input, Modal, Select } from "./ui";
import { DEFAULT_TRACK_PREFIX, MAX_TRACKS_PER_INSERT, type InsertableTrackType } from "../utils/trackCreation";

interface AddMultipleTracksModalProps {
  isOpen: boolean;
  initialType?: InsertableTrackType;
  onClose: () => void;
  onSubmit: (config: {
    count: number;
    trackType: InsertableTrackType;
    namingPrefix: string;
  }) => Promise<boolean>;
}

const TRACK_TYPE_OPTIONS = [
  { value: "audio", label: "Audio" },
  { value: "midi", label: "MIDI" },
  { value: "instrument", label: "Instrument" },
  { value: "ai", label: "AI Track" },
] as const;

export function AddMultipleTracksModal({
  isOpen,
  initialType = "audio",
  onClose,
  onSubmit,
}: AddMultipleTracksModalProps) {
  const [count, setCount] = useState("4");
  const [trackType, setTrackType] = useState<InsertableTrackType>(initialType);
  const [customPrefix, setCustomPrefix] = useState<string | null>(null);
  const namingPrefix = customPrefix ?? DEFAULT_TRACK_PREFIX[trackType];
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setCount("4");
    setTrackType(initialType);
    setCustomPrefix(null);
    setIsSubmitting(false);
  }, [initialType, isOpen]);

  const handleTypeChange = (value: string | number) => {
    const nextType = value as InsertableTrackType;
    setTrackType(nextType);
    if (!customPrefix?.trim()) setCustomPrefix(null);
  };

  const parsedCount = Number(count);
  const validCount = Number.isInteger(parsedCount) && parsedCount >= 1 && parsedCount <= MAX_TRACKS_PER_INSERT;

  const handleSubmit = async () => {
    if (!validCount || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const added = await onSubmit({
        count: parsedCount,
        trackType,
        namingPrefix: namingPrefix.trim() || DEFAULT_TRACK_PREFIX[trackType],
      });
      if (added) onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Add Multiple Tracks"
      closeOnOverlayClick={!isSubmitting}
      closeOnEscape={!isSubmitting}
      showCloseButton={!isSubmitting}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSubmit} disabled={isSubmitting || !validCount}>
            {isSubmitting ? "Adding…" : "Add Tracks"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Input
          label="Number of Tracks"
          type="number"
          min={1}
          max={MAX_TRACKS_PER_INSERT}
          fullWidth
          error={validCount ? undefined : `Enter a whole number from 1 to ${MAX_TRACKS_PER_INSERT}.`}
          value={count}
          onChange={(event) => setCount(event.target.value)}
        />
        <Select
          label="Track Type"
          value={trackType}
          onChange={handleTypeChange}
          options={TRACK_TYPE_OPTIONS.map((option) => ({ ...option }))}
          fullWidth
        />
        <Input
          label="Naming Prefix"
          type="text"
          fullWidth
          value={namingPrefix}
          onChange={(event) => setCustomPrefix(event.target.value)}
          placeholder={DEFAULT_TRACK_PREFIX[trackType]}
        />
      </div>
    </Modal>
  );
}
