import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StoreProvider } from '@/lib/StoreContext';
import { useTheme } from '@/lib/theme';

export default function RootLayout() {
  const c = useTheme();
  return (
    <StoreProvider>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.bg },
          headerTintColor: c.accent,
          headerTitleStyle: { color: c.text },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: c.bg },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'Cold-chain trips' }} />
        <Stack.Screen name="import" options={{ title: 'Get data from box' }} />
        <Stack.Screen name="live" options={{ title: 'Live temperatures' }} />
        <Stack.Screen name="trip/[id]" options={{ title: 'Trip' }} />
        <Stack.Screen name="trip/edit" options={{ title: 'Set the trip' }} />
      </Stack>
    </StoreProvider>
  );
}
