import React from 'react';

interface PosCategoryTabsProps {
  categories: string[];
  selected: string;
  onSelect: (category: string) => void;
  variant: 'desktop' | 'mobile';
}

/** Category pills shared by both POS views, with each view's active styling. */
export const PosCategoryTabs: React.FC<PosCategoryTabsProps> = ({
  categories,
  selected,
  onSelect,
  variant
}) => (
  <div
    className={`flex gap-1.5 overflow-x-auto scrollbar-none text-xs ${
      variant === 'desktop' ? 'pb-0.5' : 'pb-1'
    }`}
  >
    {categories.map(category => {
      const active = selected === category;
      const label = category === 'ALL'
        ? variant === 'desktop' ? 'Tous les articles' : 'Tous'
        : category;
      const activeClass = variant === 'desktop'
        ? 'bg-primary-container text-on-primary-container shadow-[0_0_16px_rgba(16,185,129,0.25)] font-bold'
        : 'bg-primary text-on-primary shadow-sm font-bold';
      const inactiveClass = variant === 'desktop'
        ? 'bg-surface-container border border-surface-container-high text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
        : 'bg-surface-container-high text-on-surface-variant';
      return (
        <button
          key={category}
          type="button"
          onClick={() => onSelect(category)}
          className={`px-3.5 py-1.5 rounded-lg font-semibold whitespace-nowrap transition-all ${active ? activeClass : inactiveClass}`}
        >
          {label}
        </button>
      );
    })}
  </div>
);
