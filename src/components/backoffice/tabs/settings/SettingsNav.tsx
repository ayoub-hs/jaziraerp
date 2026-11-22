import React from 'react';
import { SETTINGS_GROUPS, type SettingsSection } from './settingsSections.js';

interface SettingsNavProps {
  activeSection: SettingsSection;
  onSelect: (section: SettingsSection) => void;
}

export const SettingsNav: React.FC<SettingsNavProps> = ({ activeSection, onSelect }) => (
  <aside className="lg:w-60 shrink-0">
    <div className="lg:sticky lg:top-0 space-y-4">
      {SETTINGS_GROUPS.map(group => (
        <div key={group.label}>
          <p className="hidden lg:block px-2 mb-1.5 text-pos-badge font-bold uppercase tracking-widest text-on-surface-variant/60">
            {group.label}
          </p>
          <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
            {group.items.map(item => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`shrink-0 flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors min-h-[40px] ${
                    active
                      ? 'bg-primary-container text-on-primary-container font-bold shadow-[0_0_16px_rgba(16,185,129,0.22)]'
                      : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  </aside>
);
