import React from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { Icon, Key, mist, paper, u } from './visuals';
export function Search({
  value,
  set,
  placeholder,
}: {
  value: string;
  set: (x: string) => void;
  placeholder: string;
}) {
  return (
    <View style={s.search}>
      <Icon name="search" color={mist} size={21} />
      <TextInput
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={mist}
        value={value}
        onChangeText={set}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        style={[u.ell, { height: 48, fontSize: 16, color: paper }]}
      />
      {!!value && <Key name="close" label="Clear search" size={19} onPress={() => set('')} />}
    </View>
  );
}

const s = StyleSheet.create({
  search: {
    height: 48,
    paddingLeft: 15,
    paddingRight: 3,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    borderRadius: 12,
    backgroundColor: '#1A2947',
  },
});
