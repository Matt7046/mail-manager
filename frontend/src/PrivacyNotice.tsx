import React from 'react';
import { Linking, Text } from 'react-native';

export default function PrivacyNotice() {
  const link = { color: '#4ecdc4', textDecorationLine: 'underline' as const };
  return (
    <Text style={{ color: '#aebed4', textAlign: 'center', fontSize: 13, lineHeight: 19, marginVertical: 10 }}>
      Demo per prove con dati fittizi.{' '}
      <Text accessibilityRole="link" style={link} onPress={() => Linking.openURL('https://colorsdev.tech/privacy/')}>Privacy</Text>
      {' · '}
      <Text accessibilityRole="link" style={link} onPress={() => Linking.openURL('https://colorsdev.tech/termini/')}>Termini</Text>
    </Text>
  );
}
