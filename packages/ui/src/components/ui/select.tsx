import { useReducedMotion } from "motion/react";
import * as React from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { computeFloatingLayout, useFloatingPresence, type FloatingLayout } from "./floating";
import { PopoverContent, PopoverPortal } from "./popover";

export type SelectOption = {
  disabled?: boolean;
  icon?: React.ReactNode;
  label: React.ReactNode;
  value: string;
};

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  onValueChange?: (value: string) => void;
  options?: SelectOption[];
}

const useClientLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

const wrapperLayoutClassPattern = /^(?:(?:max-|min-)?[wh]-|flex-|shrink|grow|basis-|col-span-|self-|justify-self-)/;
const legacyNativeSelectTokenPattern = /^(?:bg-\[length:|bg-\[right_|bg-\[url\(|bg-no-repeat$|appearance-none$|pr-[789]$|pr-10$)/;

function splitSelectClasses(className?: string): { triggerClass: string; wrapperClass: string } {
  if (!className) {
    return { triggerClass: "", wrapperClass: "w-full" };
  }
  const wrapperTokens: string[] = [];
  const triggerTokens: string[] = [];
  let hasExplicitWidth = false;

  for (const token of className.split(/\s+/).filter(Boolean)) {
    const bare = token.includes(":") ? token.slice(token.lastIndexOf(":") + 1) : token;
    if (legacyNativeSelectTokenPattern.test(bare)) {
      continue;
    }
    if (/^w-/.test(bare)) {
      hasExplicitWidth = true;
    }
    if (wrapperLayoutClassPattern.test(bare) && !/^h-/.test(bare) && !/^min-h-/.test(bare) && !/^max-h-/.test(bare)) {
      wrapperTokens.push(token);
    } else {
      triggerTokens.push(token);
    }
  }

  if (!hasExplicitWidth) {
    wrapperTokens.unshift("w-full");
  }

  return {
    triggerClass: triggerTokens.join(" "),
    wrapperClass: wrapperTokens.join(" ")
  };
}

function extractOptionsFromChildren(children: React.ReactNode): SelectOption[] {
  const extracted: SelectOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) {
      return;
    }
    if (child.type === "option") {
      const optionProps = child.props as React.OptionHTMLAttributes<HTMLOptionElement>;
      extracted.push({
        disabled: Boolean(optionProps.disabled),
        label: optionProps.children ?? optionProps.label ?? String(optionProps.value ?? ""),
        value: String(optionProps.value ?? "")
      });
    } else if (child.type === "optgroup") {
      const groupProps = child.props as React.OptgroupHTMLAttributes<HTMLOptGroupElement>;
      extracted.push(...extractOptionsFromChildren(groupProps.children));
    }
  });
  return extracted;
}

function optionTextValue(label: React.ReactNode): string {
  if (typeof label === "string" || typeof label === "number") {
    return String(label);
  }
  return "";
}

function SelectLabel({ option }: { option?: SelectOption }) {
  return <>
    {option?.icon && <span aria-hidden="true" className="shrink-0">{option.icon}</span>}
    <span className="min-w-0 flex-1 truncate">{option?.label ?? ""}</span>
  </>;
}

const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      "aria-label": ariaLabel,
      "aria-labelledby": ariaLabelledBy,
      children,
      className,
      defaultValue,
      disabled = false,
      id,
      name,
      onBlur,
      onChange,
      onFocus,
      onValueChange,
      options,
      required,
      style,
      title,
      value,
      ...restProps
    },
    ref
  ) => {
    const resolvedOptions = React.useMemo(
      () => options ?? extractOptionsFromChildren(children),
      [children, options]
    );
    const isControlled = value !== undefined;
    const [uncontrolledValue, setUncontrolledValue] = React.useState<string>(() =>
      defaultValue !== undefined ? String(defaultValue) : resolvedOptions[0]?.value ?? ""
    );
    const currentValue = isControlled ? String(value ?? "") : uncontrolledValue;
    const selectedOption = React.useMemo(() =>
      resolvedOptions.find((option) => option.value === currentValue) ?? resolvedOptions[0],
      [currentValue, resolvedOptions]
    );

    const [open, setOpen] = React.useState(false);
    const [highlightedIndex, setHighlightedIndex] = React.useState<number>(-1);
    const [layout, setLayout] = React.useState<FloatingLayout>();
    const reduced = useReducedMotion();
    const [keyboardOpen, setKeyboardOpen] = React.useState(false);
    const instant = reduced || keyboardOpen;
    const { ending, mounted } = useFloatingPresence(open, instant ? 0 : undefined);
    const pointerToggledRef = React.useRef(false);

    const nativeSelectRef = React.useRef<HTMLSelectElement | null>(null);
    const triggerRef = React.useRef<HTMLButtonElement>(null);
    const listRef = React.useRef<HTMLDivElement>(null);
    const typeaheadRef = React.useRef({ buffer: "", timer: undefined as number | undefined });
    const listboxId = React.useId();

    const assignNativeSelectRef = React.useCallback(
      (node: HTMLSelectElement | null) => {
        nativeSelectRef.current = node;
        if (typeof ref === "function") {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      },
      [ref]
    );

    const updateLayout = React.useCallback(() => {
      const trigger = triggerRef.current;
      if (!trigger) {
        return;
      }
      const rect = trigger.getBoundingClientRect();
      const next = computeFloatingLayout(rect, {
        gap: 6,
        maxWidth: Math.max(rect.width, 320),
        minWidth: Math.max(Math.round(rect.width), 148),
        preferredHeight: 344
      });
      setLayout(current => current && current.left === next.left && current.width === next.width &&
        current.maxHeight === next.maxHeight && current.offset === next.offset && current.placement === next.placement
        ? current : next);
    }, []);

    const selectOptionValue = React.useCallback(
      (nextValue: string) => {
        if (!isControlled) {
          setUncontrolledValue(nextValue);
        }
        onValueChange?.(nextValue);
        if (onChange && nativeSelectRef.current) {
          const syntheticEvent = {
            currentTarget: Object.assign(nativeSelectRef.current, { value: nextValue }),
            target: Object.assign(nativeSelectRef.current, { value: nextValue })
          } as React.ChangeEvent<HTMLSelectElement>;
          onChange(syntheticEvent);
        }
      },
      [isControlled, onChange, onValueChange]
    );

    const findNextEnabledIndex = React.useCallback(
      (startIndex: number, delta: 1 | -1): number => {
        const count = resolvedOptions.length;
        if (count === 0) {
          return -1;
        }
        let cursor = startIndex;
        for (let step = 0; step < count; step += 1) {
          cursor = (cursor + delta + count) % count;
          if (!resolvedOptions[cursor]?.disabled) {
            return cursor;
          }
        }
        return -1;
      },
      [resolvedOptions]
    );

    const openMenu = React.useCallback((keyboard = false) => {
      if (disabled || resolvedOptions.length === 0) {
        return;
      }
      updateLayout();
      setKeyboardOpen(keyboard);
      const selectedIdx = resolvedOptions.findIndex((option) => option.value === currentValue && !option.disabled);
      setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : findNextEnabledIndex(-1, 1));
      setOpen(true);
    }, [currentValue, disabled, findNextEnabledIndex, resolvedOptions, updateLayout]);

    const closeMenu = React.useCallback((restoreFocus = false) => {
      setOpen(false);
      if (restoreFocus) {
        triggerRef.current?.focus({ preventScroll: true });
      }
    }, []);

    useClientLayoutEffect(() => {
      if (!open) {
        return;
      }
      updateLayout();
    }, [open, updateLayout, resolvedOptions.length]);

    React.useEffect(() => {
      if (!open) {
        return;
      }
      const handlePointerDown = (event: MouseEvent) => {
        const target = event.target as Node | null;
        if (triggerRef.current?.contains(target) || listRef.current?.contains(target)) {
          return;
        }
        closeMenu(false);
      };
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeMenu(true);
        } else if (event.key === "ArrowDown") {
          event.preventDefault();
          setHighlightedIndex((current) => findNextEnabledIndex(current, 1));
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setHighlightedIndex((current) => findNextEnabledIndex(current < 0 ? 0 : current, -1));
        } else if (event.key === "Home") {
          event.preventDefault();
          setHighlightedIndex(findNextEnabledIndex(-1, 1));
        } else if (event.key === "End") {
          event.preventDefault();
          setHighlightedIndex(findNextEnabledIndex(0, -1));
        } else if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          const activeOption = resolvedOptions[highlightedIndex];
          if (activeOption && !activeOption.disabled) {
            selectOptionValue(activeOption.value);
            closeMenu(true);
          }
        } else if (event.key === "Tab") {
          closeMenu(false);
        } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const state = typeaheadRef.current;
          if (state.timer !== undefined) {
            window.clearTimeout(state.timer);
          }
          state.buffer = (state.buffer + event.key).toLowerCase();
          state.timer = window.setTimeout(() => {
            state.buffer = "";
            state.timer = undefined;
          }, 500);
          const matchIndex = resolvedOptions.findIndex(
            (option) => !option.disabled && optionTextValue(option.label).toLowerCase().startsWith(state.buffer)
          );
          if (matchIndex >= 0) {
            setHighlightedIndex(matchIndex);
          }
        }
      };

      const handleViewportChange = (event: Event) => {
        if (event.target !== listRef.current) updateLayout();
      };
      document.addEventListener("mousedown", handlePointerDown);
      document.addEventListener("keydown", handleKeyDown, true);
      window.addEventListener("resize", handleViewportChange);
      window.addEventListener("scroll", handleViewportChange, true);
      return () => {
        document.removeEventListener("mousedown", handlePointerDown);
        document.removeEventListener("keydown", handleKeyDown, true);
        window.removeEventListener("resize", handleViewportChange);
        window.removeEventListener("scroll", handleViewportChange, true);
      };
    }, [closeMenu, findNextEnabledIndex, highlightedIndex, open, resolvedOptions, selectOptionValue, updateLayout]);

    React.useEffect(() => {
      if (!open || highlightedIndex < 0) {
        return;
      }
      const optionEl = listRef.current?.children[highlightedIndex];
      optionEl?.scrollIntoView({ block: "nearest" });
    }, [highlightedIndex, open]);

    React.useEffect(() => () => {
      if (typeaheadRef.current.timer !== undefined) {
        window.clearTimeout(typeaheadRef.current.timer);
      }
    }, []);

    const nativeOptions = React.useMemo(() => options
      ? options.map((option) => (
          <option className="theme-aware-select-option" disabled={option.disabled} key={option.value} value={option.value}>
            {option.label}
          </option>
        ))
      : children, [options, children]);
    const handleNativeChange = React.useCallback((event: React.ChangeEvent<HTMLSelectElement>) => {
      if (!isControlled) setUncontrolledValue(event.target.value);
      onChange?.(event);
      onValueChange?.(event.target.value);
    }, [isControlled, onChange, onValueChange]);

    const renderOption = React.useCallback((option: SelectOption, index: number, highlighted: boolean) => {
      const selected = option.value === currentValue;
      return (
        <button
          aria-selected={selected}
          className={cn(
            "flex h-8 w-full min-w-0 cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2.5 text-left text-[13px] font-normal outline-none transition-colors duration-(--ui-duration-feedback)",
            option.disabled && "pointer-events-none opacity-45",
            highlighted ? "bg-accent text-foreground" : "text-foreground/90 hover:bg-secondary",
            selected && "font-medium text-foreground"
          )}
          data-highlighted={highlighted ? "" : undefined}
          data-select-index={index}
          data-selected={selected ? "" : undefined}
          disabled={option.disabled}
          key={option.value}
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => {
            if (!option.disabled) {
              setHighlightedIndex(index);
            }
          }}
          onClick={(event) => {
            event.preventDefault();
            if (option.disabled) {
              return;
            }
            selectOptionValue(option.value);
            closeMenu(true);
          }}
          role="option"
          type="button"
        >
          <SelectLabel option={option} />
          <Check
            aria-hidden="true"
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-primary transition-opacity duration-(--ui-duration-feedback)",
              selected ? "opacity-100" : "opacity-0"
            )}
          />
        </button>
      );
    }, [closeMenu, currentValue, selectOptionValue]);

    // Keep every option in the DOM for accessibility and native scrolling.
    // Only the old and new highlights need a different React element.
    const idleOptions = React.useMemo(() => mounted
      ? resolvedOptions.map((option, index) => renderOption(option, index, false))
      : [], [mounted, resolvedOptions, renderOption]);
    const menuOptions = React.useMemo(() => {
      if (!idleOptions[highlightedIndex]) return idleOptions;
      const result = idleOptions.slice();
      result[highlightedIndex] = renderOption(resolvedOptions[highlightedIndex], highlightedIndex, true);
      return result;
    }, [highlightedIndex, idleOptions, renderOption, resolvedOptions]);

    const { triggerClass, wrapperClass } = React.useMemo(() => splitSelectClasses(className), [className]);

    return (
      <span className={cn("relative inline-flex min-w-0 max-w-full align-middle", wrapperClass)} style={style}>
        {/* Accessible native select synced for SSR, forms, and automated test compatibility */}
        <select
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          className="theme-aware-select sr-only"
          disabled={disabled}
          id={id}
          name={name}
          onChange={handleNativeChange}
          ref={assignNativeSelectRef}
          required={required}
          tabIndex={-1}
          value={currentValue}
          {...restProps}
        >
          {nativeOptions}
        </select>

        <button
          aria-controls={open ? listboxId : undefined}
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          className={cn(
            "inline-flex h-8 w-full min-w-0 cursor-pointer select-none items-center justify-between gap-2 rounded-md border-0 bg-card px-2.5 text-left text-[13px] font-medium text-foreground shadow-control outline-none transition-[background-color,box-shadow,color] duration-(--ui-duration-feedback) hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-45",
            open && "bg-surface-subtle",
            triggerClass
          )}
          data-ui-select=""
          data-popup-open={open ? "" : undefined}
          disabled={disabled}
          onBlur={onBlur as unknown as React.FocusEventHandler<HTMLButtonElement>}
          onPointerDown={(event) => {
            if (event.button !== 0 || disabled) {
              return;
            }
            event.preventDefault();
            pointerToggledRef.current = true;
            triggerRef.current?.focus({ preventScroll: true });
            if (open) {
              closeMenu(false);
            } else {
              openMenu();
            }
          }}
          onClick={(event) => {
            event.preventDefault();
            if (pointerToggledRef.current) {
              pointerToggledRef.current = false;
              return;
            }
            if (open) {
              closeMenu(false);
            } else {
              openMenu();
            }
          }}
          onFocus={onFocus as unknown as React.FocusEventHandler<HTMLButtonElement>}
          onKeyDown={(event) => {
            if (open) {
              return;
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              openMenu(true);
            }
          }}
          ref={triggerRef}
          title={title ?? (selectedOption ? optionTextValue(selectedOption.label) || undefined : undefined)}
          type="button"
        >
          <SelectLabel option={selectedOption} />
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-(--ui-duration-popover)",
              open && "rotate-180 text-foreground"
            )}
          />
        </button>

        <PopoverPortal open={mounted && Boolean(layout)}>
          {mounted && layout ? (
            <div
              className="ui-floating-popup fixed z-[160]"
              data-instant={instant ? "" : undefined}
              aria-hidden={ending || undefined}
              data-ending-style={ending ? "" : undefined}
              data-side={layout.placement === "above" ? "top" : "bottom"}
              style={{
                left: `${layout.left}px`,
                width: `${layout.width}px`,
                ...(layout.placement === "above"
                  ? { bottom: `${layout.offset}px` }
                  : { top: `${layout.offset}px` })
              }}
            >
              <PopoverContent
                aria-label={ariaLabel}
                className="ui-menu-scroll overflow-y-auto p-1.5"
                id={listboxId}
                ref={listRef}
                role="listbox"
                style={{ maxHeight: `${layout.maxHeight}px` }}
              >
                {menuOptions}
              </PopoverContent>
            </div>
          ) : null}
        </PopoverPortal>
      </span>
    );
  }
);

Select.displayName = "Select";

export { Select };
