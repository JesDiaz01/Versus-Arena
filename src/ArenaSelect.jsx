// src/ArenaSelect.jsx
// One fight setting. Each choice carries a short line saying what it changes, because names
// like "Composite" mean nothing to someone new to powerscaling.
import { useId } from "react";
import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";

export default function ArenaSelect({ label, value, onChange, options }) {
  const id = useId();
  return (
    <Select.Root value={value} onValueChange={onChange}>
      <Select.Trigger className="setting-trigger" aria-labelledby={id}>
        <span className="setting-label" id={id}>{label}</span>
        <span className="setting-value"><Select.Value /></span>
        <Select.Icon className="setting-icon"><ChevronDown size={16} /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content className="setting-menu" position="popper" sideOffset={6} collisionPadding={12}>
          <Select.Viewport>
            {options.map((o) => (
              <Select.Item key={o.value} value={o.value} className="setting-item">
                <span className="setting-item-text">
                  <Select.ItemText>{o.value}</Select.ItemText>
                  <span className="setting-item-note">{o.note}</span>
                </span>
                <Select.ItemIndicator><Check size={16} /></Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
