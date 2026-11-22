import React, { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { AuthCredentialsModal } from '../../../shared/AuthCredentialsModal.js';
import { authService } from '../../../../services/authService.js';

export const SecuritySettingsPanel: React.FC = () => {
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAuthConfigured, setIsAuthConfigured] = useState<boolean>(() => authService.isConfigured());

  useEffect(() => {
    authService.syncStatus()
      .then(status => setIsAuthConfigured(status.configured))
      .catch(() => {
        // Keep the cached state; the modal reports its own errors.
      });
  }, []);

  return (
    <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
          <KeyRound className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-base font-black text-on-surface">Sécurité</h2>
          <p className="text-xs text-on-surface-variant font-medium mt-0.5">
            Code PIN de déverrouillage de caisse et mot de passe principal administrateur.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between pt-2 border-t border-surface-container-highest/40">
        <div>
          <div className="text-xs font-bold text-on-surface">
            {isAuthConfigured ? 'Sécurité configurée' : 'Sécurité non configurée'}
          </div>
          <p className="text-pos-badge text-on-surface-variant/70 mt-0.5">
            {isAuthConfigured
              ? 'Le code PIN et le mot de passe principal sont actifs.'
              : 'Définissez un code PIN pour verrouiller l\'accès à la caisse.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIsAuthModalOpen(true)}
          className="flex items-center gap-1.5 px-4 py-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 rounded-xl text-xs font-bold transition-colors shadow-sm cursor-pointer min-h-[44px]"
        >
          <KeyRound className="w-3.5 h-3.5 text-primary" />
          <span>{isAuthConfigured ? 'Modifier le code PIN / MDP' : 'Configurer le code PIN'}</span>
        </button>
      </div>

      <AuthCredentialsModal
        isOpen={isAuthModalOpen}
        mode={isAuthConfigured ? 'CHANGE' : 'SETUP'}
        onClose={() => setIsAuthModalOpen(false)}
        onSuccess={() => {
          setIsAuthConfigured(true);
          setIsAuthModalOpen(false);
        }}
      />
    </div>
  );
};
