import React, { useState } from 'react';
import { View, Text, Modal, TextInput, Pressable, ScrollView, Linking, Platform } from 'react-native';

export default function PrivacyPanel({ mail = false }: { mail?: boolean }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (Platform.OS !== 'web') return null;
  const clear = () => { setPassword(''); setNext(''); setConfirm(''); };
  const close = () => { if (!busy) { clear(); setNote(''); setOpen(false); } };
  const request = async (op: 'change' | 'export' | 'disconnect') => {
    if (busy) return;
    if (!password) return setNote('Inserisci la password master attuale.');
    if (op === 'change' && (next.length < 12 || next !== confirm))
      return setNote('Inserisci due volte la stessa nuova password di almeno 12 caratteri.');
    if (op === 'export' && !window.confirm('Il file JSON contiene dati personali leggibili. Salvalo solo su un dispositivo privato. Continuare?')) return;
    if (op === 'disconnect' && !window.confirm('Chiudere le altre sessioni e revocare lo sblocco dell’app nativa? La password master e le passkey resteranno invariate.')) return;
    setBusy(true);
    setNote('');
    try {
      const res = await fetch('/api/auth/privacy/' + op, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Colors-App': '1' },
        body: JSON.stringify({master_password: password, new_password: op === 'change' ? next : undefined}),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(typeof data.detail === 'string' ? data.detail : 'Controlla i dati e riprova.');
      }
      if (op === 'export') {
        const blob = await res.blob();
        if (!blob.type.includes('application/json')) throw new Error('Aggiorna la pagina e riprova.');
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = mail ? 'mail-manager-dati.json' : 'password-manager-dati.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        setNote('Scaricamento avviato. Conserva il file al sicuro.');
      } else {
        const data = await res.json();
        if (data.ok !== true) throw new Error('Cambio non confermato.');
        setNote(op === 'change' ? 'Password master aggiornata. Altre sessioni chiuse e sblocco nativo revocato.'
          : 'Altre sessioni chiuse e sblocco nativo revocato.');
      }
    } catch (e: any) { setNote(e.message || 'Richiesta non riuscita.'); }
    finally { clear(); setBusy(false); }
  };
  const color = '#dbe6f5';
  const input = {backgroundColor:'#10192c', color:'#fff', padding:12, borderRadius:8};
  const action = {color:'#6ae1d7', fontSize:15, fontWeight:'600' as const, paddingVertical:9};
  const project = mail ? 'Mail Manager' : 'Password Manager';
  return <>
    <Pressable disabled={busy} accessibilityRole="button" accessibilityLabel="Dati e sicurezza"
      onPress={() => setOpen(true)}><Text style={{...action,paddingHorizontal:5}}>Dati</Text></Pressable>
    <Modal transparent visible={open} onRequestClose={close}>
      <View style={{flex:1,justifyContent:'center',alignItems:'center',backgroundColor:'#000a',padding:14}}>
        <View style={{width:'100%',maxWidth:470,maxHeight:'95%',backgroundColor:'#192542',borderRadius:18,padding:20}}>
          <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}>
            <Text style={{fontWeight:'700',fontSize:19,color:'#fff'}}>Dati e sicurezza</Text>
            <Pressable disabled={busy} onPress={close}><Text style={action}>Chiudi</Text></Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{gap:10,paddingBottom:10}}>
            <Text style={{color,lineHeight:20}}>Conferma la password master per scaricare i dati o cambiarla. {mail ? 'Le password delle caselle restano invariate.' : 'Le passkey rimangono attive.'}</Text>
            <TextInput secureTextEntry autoComplete="current-password" style={input} editable={!busy} accessibilityLabel="Password attuale" placeholder="Password master attuale" placeholderTextColor="#a5b7cd" value={password} onChangeText={setPassword}/>
            <TextInput secureTextEntry autoComplete="new-password" style={input} editable={!busy} accessibilityLabel="Nuova password" placeholder="Nuova password, almeno 12 caratteri" placeholderTextColor="#a5b7cd" value={next} onChangeText={setNext}/>
            <TextInput secureTextEntry autoComplete="new-password" style={input} editable={!busy} accessibilityLabel="Ripeti la password" placeholder="Ripeti la nuova password" placeholderTextColor="#a5b7cd" value={confirm} onChangeText={setConfirm}/>
            <Pressable disabled={busy} onPress={() => request('change')} style={{padding:12,borderRadius:8,backgroundColor:'#6ae1d7'}}><Text style={{textAlign:'center',color:'#10192c',fontWeight:'700'}}>Cambia password master</Text></Pressable>
            <Pressable disabled={busy} onPress={() => request('disconnect')}><Text style={action}>Chiudi le altre sessioni e revoca lo sblocco nativo</Text></Pressable>
            {!!(busy || note) && <Text accessibilityLiveRegion="polite" style={{color:'#ffdc96'}}>{busy ? 'Operazione in corso…' : note}</Text>}
            <Text style={{color,lineHeight:20}}>{mail ? 'Include profilo, caselle, regole, registro invii e intestazioni. Esclude corpi, allegati, token e password.' : 'Include profilo, nomi, utenti, URL, categorie e tag. Esclude password, note e passkey.'}</Text>
            <Pressable disabled={busy} onPress={() => request('export')}><Text style={action}>Scarica il riepilogo JSON</Text></Pressable>
            <Text style={{color,lineHeight:20}}>Per ottenere una copia completa o chiedere la cancellazione, scrivi dal tuo indirizzo di accesso. Verificheremo la richiesta prima di procedere. Non allegare password o codici.</Text>
            <Pressable onPress={() => Linking.openURL('mailto:matteo.santangelo@colorsdev.tech?subject=' + encodeURIComponent('Richiesta di cancellazione account - ' + project))}><Text style={action}>Richiedi cancellazione account</Text></Pressable>
            <Pressable onPress={() => Linking.openURL('https://colorsdev.tech/privacy/')}><Text style={action}>Informativa e altri diritti</Text></Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  </>;
}
