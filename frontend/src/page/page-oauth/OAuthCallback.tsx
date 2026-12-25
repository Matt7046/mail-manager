import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { api, currentUser } from '@/src/services/api';
import { clearPending } from '@/src/lib/vaultSession';

function readQuery(): { code?: string; state?: string; error?: string; errorDesc?: string } {
  if (typeof window === 'undefined') return {};
  const sp = new URLSearchParams(window.location.search);
  return {
    code: sp.get('code') || undefined,
    state: sp.get('state') || undefined,
    error: sp.get('error') || undefined,
    errorDesc: sp.get('error_description') || undefined,
  };
}

export default function OAuthCallback({ provider }: { provider: 'google' | 'microsoft' }) {
  const router = useRouter();
  const params = useLocalSearchParams<{ code?: string; state?: string; error?: string }>();
  const [msg, setMsg] = useState('Completamento OAuth…');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const q = {
        code: (params.code as string) || readQuery().code,
        state: (params.state as string) || readQuery().state,
        error: (params.error as string) || readQuery().error,
        errorDesc: readQuery().errorDesc,
      };
      clearPending();
      if (q.error) {
        setMsg(`OAuth annullato: ${q.errorDesc || q.error}`);
        return;
      }
      if (!q.code || !q.state) {
        setMsg('Parametri OAuth mancanti (code/state).');
        return;
      }
      try {
        const email = await currentUser();
        if (cancelled) return;
        if (!email) throw new Error('Sessione scaduta. Rientra e riprova il collegamento.');
        const acc = await api.oauthComplete(provider, { email, code: q.code, state: q.state });
        if (cancelled) return;
        setMsg(`Collegato ${acc.address}. Reindirizzo…`);
        setTimeout(() => router.replace('/accounts'), 800);
      } catch (e: any) {
        if (!cancelled) setMsg(e.message || 'OAuth fallito');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params.code, params.state, params.error, provider, router]);

  return (
    <View style={styles.box}>
      <ActivityIndicator color="#4ecdc4" />
      <Text style={styles.text}>{msg}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flex: 1,
    backgroundColor: '#0b1220',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  text: { color: '#eee', marginTop: 16, textAlign: 'center', lineHeight: 22 },
});
