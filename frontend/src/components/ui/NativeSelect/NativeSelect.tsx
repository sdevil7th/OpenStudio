import { fieldDescription } from "../../../utils/fieldAccessibility";
import { forwardRef, useId } from 'react';
import classNames from 'classnames';
import { ChevronDown } from 'lucide-react';
import {
  NativeSelectProps,
  NativeSelectOption,
  nativeSelectSizeStyles,
  nativeSelectVariantStyles,
} from './NativeSelect.types';

/**
 * NativeSelect Component
 *
 * A flexible select component designed for dynamic options from APIs.
 * Accepts simple arrays (strings/numbers) and auto-transforms them to options.
 *
 * @example
 * ```tsx
 * // With string array (common for API data)
 * <NativeSelect
 *   options={config.inputs} // ["Input 1", "Input 2", "Input 3"]
 *   value={selectedInput}
 *   onChange={(val) => setSelectedInput(val)}
 * />
 *
 * // With number array and format function
 * <NativeSelect
 *   options={[44100, 48000, 96000]}
 *   value={sampleRate}
 *   onChange={(val) => setSampleRate(Number(val))}
 *   formatLabel={(val) => `${val} Hz`}
 * />
 *
 * // With loading state
 * <NativeSelect
 *   options={devices}
 *   value={selectedDevice}
 *   onChange={handleChange}
 *   loading={isLoading}
 *   placeholder="Select device"
 * />
 *
 * // Compact variant for track headers
 * <NativeSelect
 *   variant="compact"
 *   size="xs"
 *   options={midiDevices}
 *   value={track.midiInputDevice}
 *   onChange={handleDeviceChange}
 *   title={track.midiInputDevice || "No Device"}
 * />
 * ```
 */
export const NativeSelect = forwardRef<HTMLSelectElement, NativeSelectProps>(
  (
    {
      options,
      value,
      onChange,
      size = 'md',
      variant = 'default',
      placeholder,
      showPlaceholder = true,
      fullWidth = false,
      disabled = false,
      loading = false,
      label,
      error,
      formatLabel,
      className,
      title,
      ...rest
    },
    ref
  ) => {
    const generatedId = useId();
    const selectId = rest.id ?? generatedId;
    // Normalize options to {value, label, disabled?} format
    const normalizedOptions: NativeSelectOption[] = options.map((opt) => {
      if (typeof opt === 'string' || typeof opt === 'number') {
        const optValue = opt;
        const optLabel = formatLabel ? formatLabel(opt) : String(opt);
        return { value: optValue, label: optLabel };
      }
      // Already structured option
      return {
        value: opt.value,
        label: formatLabel ? formatLabel(opt.value) : opt.label,
        disabled: opt.disabled,
      };
    });

    const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
      if (onChange) {
        const selectedValue = e.target.value;
        // Try to find original type from options
        const matchingOpt = normalizedOptions.find(
          (opt) => String(opt.value) === selectedValue
        );
        if (matchingOpt) {
          onChange(matchingOpt.value);
        } else {
          onChange(selectedValue);
        }
      }
    };

    const isDisabled = disabled || loading;

    const selectClasses = classNames(
      nativeSelectSizeStyles[size],
      nativeSelectVariantStyles[variant],
      'min-w-0 max-w-full w-full appearance-none rounded cursor-pointer transition-colors',
      fullWidth && 'w-full',
      error && 'border-red-500 focus:border-red-500',
      isDisabled && 'opacity-60 cursor-not-allowed',
      loading && 'bg-neutral-900',
      className
    );

    const WrapperComponent = label ? 'div' : 'span';
    const wrapperClasses = classNames(label ? 'block' : 'inline-block', 'min-w-0 max-w-full', fullWidth && 'w-full');
    const controlClasses = classNames('relative inline-flex min-w-0 max-w-full', fullWidth && 'w-full');

    return (
      <WrapperComponent className={wrapperClasses}>
        {label && (
          <label htmlFor={selectId} className="block text-sm font-medium text-neutral-400 mb-1">
            {label}
          </label>
        )}

        <span className={controlClasses}>
          <select
            {...rest}
            aria-invalid={error ? true : rest["aria-invalid"]}
            aria-describedby={fieldDescription(rest["aria-describedby"],`${selectId}-message`,!!error)}
            aria-busy={loading ? true : rest["aria-busy"]}
            id={selectId}
            ref={ref}
            value={loading ? '' : (value !== undefined ? String(value) : '')}
            onChange={handleChange}
            disabled={isDisabled}
            className={selectClasses}
            title={title}
          >
            {loading ? (
              <option className="bg-neutral-900 text-white">--</option>
            ) : (
              <>
                {showPlaceholder && placeholder && (
                  <option value="" disabled className="bg-neutral-900 text-neutral-400">
                    {placeholder}
                  </option>
                )}
                {normalizedOptions.map((opt) => (
                  <option
                    key={String(opt.value)}
                    value={String(opt.value)}
                    disabled={opt.disabled}
                    className="bg-neutral-900 text-white"
                  >
                    {opt.label}
                  </option>
                ))}
              </>
            )}
          </select>
          <ChevronDown
            size={12}
            className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-neutral-500"
            aria-hidden="true"
          />
        </span>

        {error && (
          <span id={`${selectId}-message`} role="alert" className="block text-xs text-red-500 mt-1">{error}</span>
        )}
      </WrapperComponent>
    );
  }
);

NativeSelect.displayName = 'NativeSelect';
