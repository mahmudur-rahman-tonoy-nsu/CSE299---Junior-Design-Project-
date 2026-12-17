import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import MapView, { Circle, Marker } from 'react-native-maps';
import QRCode from 'react-native-qrcode-svg';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, FlatList, Image, KeyboardAvoidingView, Linking, Modal, Platform,
  Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View
} from 'react-native';

type Role = 'driver' | 'owner' | 'admin';
type User = { id: string; fullName: string; email: string; role: Role; phone?: string; address?: string; status?: string; createdAt?: string };
type Listing = { id: string; name: string; area: string; address: string; mapUrl?: string; description?: string; price: number; ratePerHour?: number; daily?: number; monthly?: number; motorcycleMonthly?: number; spaces: number; total: number; vehicles: string[]; img?: string; images?: { id?: string; url: string }[]; status?: string; verified?: boolean; owner?: string; availableDate?: string; availableFrom?: string; availableTo?: string; hours?: string; distanceMeters?: number | null; lat?: number; lng?: number };
type Booking = { id: string; listingId: string; listingName?: string; driverName?: string; area?: string; date: string; time: string; hours: number; vehicle: string; total: number; status: string };
type Session = { token: string; user: User };
type Photo = { uri: string; name: string; type: string };
type ChatMessage = { role: 'user' | 'assistant'; text: string; source?: string; retryMessage?: string; matches?: Listing[] };

const STORAGE_KEY = 'parking-kothay.session';
const API_URL_KEY = 'parking-kothay.apiUrl';
const configuredApiBase = String(Constants.expoConfig?.extra?.apiUrl || 'http://localhost:3000/api').replace(/\/$/, '');
const expoHost = (Constants.expoGoConfig?.debuggerHost || Constants.expoConfig?.hostUri)?.split(':')[0];
const DEFAULT_API_BASE = expoHost
  ? configuredApiBase.replace(/^(https?:\/\/)(localhost|127\.0\.0\.1)(?=:)/i, `$1${expoHost}`)
  : configuredApiBase;
const dhakaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  const session: Session | null = raw ? JSON.parse(raw) : null;
  const apiBase = (await AsyncStorage.getItem(API_URL_KEY) || DEFAULT_API_BASE).replace(/\/$/, '');
  const headers = new Headers(options.headers || {});
  if (session?.token) headers.set('Authorization', `Bearer ${session.token}`);
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  let response: Response;
  try { response = await fetch(`${apiBase}${path}`, { ...options, headers }); }
  catch { throw new Error(`Could not reach ${apiBase}. Set the API URL in Profile to your computer's LAN address.`); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The request failed.');
  return data as T;
}

function Field(props: React.ComponentProps<typeof TextInput> & { label: string }) {
  return <View style={styles.fieldWrap}><Text style={styles.label}>{props.label}</Text><TextInput {...props} placeholderTextColor="#74839a" style={[styles.input, props.multiline && styles.multiline]} /></View>;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [booting, setBooting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('Parking');
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authRole, setAuthRole] = useState<Role>('driver');
  const [listings, setListings] = useState<Listing[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | Role>('all');
  const [userEditTarget, setUserEditTarget] = useState<User | null>(null);
  const [userEditForm, setUserEditForm] = useState({ fullName: '', phone: '', address: '', role: 'driver' as Role, status: 'active', password: '' });
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [profileAddress, setProfileAddress] = useState('');
  const [profilePassword, setProfilePassword] = useState('');
  const [searchText, setSearchText] = useState('');
  const [searchMode, setSearchMode] = useState<'name' | 'current'>('name');
  const [searchDate, setSearchDate] = useState(dhakaToday());
  const [searchTime, setSearchTime] = useState('10:00');
  const [searchHours, setSearchHours] = useState('1');
  const [searchVehicle, setSearchVehicle] = useState('Any vehicle');
  const [searchMaxPrice, setSearchMaxPrice] = useState('');
  const [searchResults, setSearchResults] = useState<Listing[]>([]);
  const [searchCenter, setSearchCenter] = useState<{ latitude: number; longitude: number } | null>(null);
  const [selectedListing, setSelectedListing] = useState<Listing | null>(null);
  const [passTarget, setPassTarget] = useState<Booking | null>(null);
  const [editTarget, setEditTarget] = useState<Listing | null>(null);
  const [editListingForm, setEditListingForm] = useState({ name: '', area: '', address: '', mapUrl: '', price: '', daily: '', monthly: '', motorcycleMonthly: '', spaces: '', total: '', vehicles: 'Car', availableDate: '', availableFrom: '', availableTo: '', description: '' });
  const [apiUrl, setApiUrl] = useState(DEFAULT_API_BASE);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [newListing, setNewListing] = useState({ name: '', area: '', address: '', mapUrl: '', price: '50', daily: '400', monthly: '8800', motorcycleMonthly: '5280', total: '1', vehicles: 'Car', availableDate: dhakaToday(), availableFrom: '09:00', availableTo: '17:00', description: '' });
  const [message, setMessage] = useState('');
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [conversationId, setConversationId] = useState('');
  const [bookingTarget, setBookingTarget] = useState<Listing | null>(null);
  const [bookingDate, setBookingDate] = useState(dhakaToday());
  const [bookingTime, setBookingTime] = useState('12:00');
  const [bookingHours, setBookingHours] = useState('1');
  const [bookingVehicle, setBookingVehicle] = useState('Car');

  const loadData = useCallback(async (role?: Role) => {
    const activeRole = role || session?.user.role;
    const publicData = await request<{ listings: Listing[] }>('/listings');
    setListings(publicData.listings || []);
    if (!activeRole) return;
    if (activeRole === 'driver') {
      const result = await request<{ bookings: Booking[] }>('/bookings/mine');
      setBookings(result.bookings || []);
    } else if (activeRole === 'owner') {
      const [owned, result] = await Promise.all([
        request<{ listings: Listing[] }>('/owner/listings'),
        request<{ bookings: Booking[] }>('/owner/bookings')
      ]);
      setListings(owned.listings || []);
      setBookings(result.bookings || []);
    } else {
      const [all, result, accountData] = await Promise.all([
        request<{ listings: Listing[] }>('/admin/listings'),
        request<{ bookings: Booking[] }>('/admin/bookings'),
        request<{ users: User[] }>('/admin/users')
      ]);
      setListings(all.listings || []);
      setBookings(result.bookings || []);
      setUsers(accountData.users || []);
    }
  }, [session?.user.role]);

  useEffect(() => {
    (async () => {
      try {
        const savedApiUrl = await AsyncStorage.getItem(API_URL_KEY);
        const initialApiUrl = savedApiUrl || DEFAULT_API_BASE;
        setApiUrl(initialApiUrl);
        if (!savedApiUrl) await AsyncStorage.setItem(API_URL_KEY, initialApiUrl);
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const stored: Session = JSON.parse(raw);
          const current = await request<{ user: User }>('/auth/me');
          const valid = { ...stored, user: current.user };
          setSession(valid);
          setProfileName(current.user.fullName);
          setProfilePhone(current.user.phone || '');
          setProfileAddress(current.user.address || '');
          setTab('Overview');
          await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(valid));
          await loadData(current.user.role);
        } else await loadData();
      } catch { await AsyncStorage.removeItem(STORAGE_KEY); }
      finally { setBooting(false); }
    })();
  }, []);

  async function authenticate() {
    if (mode === 'register' && authRole === 'owner' && !phone.trim()) {
      return Alert.alert('Phone required', 'Parking Owners must provide a phone number to register.');
    }
    setBusy(true);
    try {
      const result = mode === 'login'
        ? await request<Session>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password, role: authRole }) })
        : await request<Session>('/auth/register', { method: 'POST', body: JSON.stringify({ fullName: name, phone, email, password, role: authRole }) });
      setSession(result);
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(result));
      setProfileName(result.user.fullName);
      setProfilePhone(result.user.phone || '');
      setProfileAddress(result.user.address || '');
      setTab('Overview');
      await loadData(result.user.role);
      if (result.user.role === 'driver') {
        Alert.alert('Use your location?', 'Allow location access to find approved parking within 100 metres of your current location.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Allow', onPress: () => { setTab('Search'); searchNearby(); } }
        ]);
      }
    } catch (error) { Alert.alert('Sign in failed', (error as Error).message); }
    finally { setBusy(false); }
  }

  async function signOut() {
    await AsyncStorage.removeItem(STORAGE_KEY);
    setSession(null); setBookings([]); setUsers([]); setTab('Parking'); setChat([]); setConversationId(''); setSearchResults([]);
  }

  async function saveApiUrl() {
    const value = apiUrl.trim().replace(/\/$/, '');
    if (!/^https?:\/\/.+\/api$/i.test(value)) return Alert.alert('Invalid API URL', 'Enter the backend address ending in /api, for example http://192.168.1.10:3000/api.');
    await AsyncStorage.setItem(API_URL_KEY, value);
    setApiUrl(value);
    Alert.alert('Saved', 'The API address is stored on this device.');
  }

  async function saveProfile() {
    if (session?.user.role === 'owner' && !profilePhone.trim()) {
      return Alert.alert('Phone required', 'Parking Owners need a phone number before adding listings.');
    }
    setBusy(true);
    try {
      const changes: Record<string, string> = {
        fullName: profileName.trim(),
        phone: profilePhone.trim(),
        address: profileAddress.trim()
      };
      if (profilePassword) changes.password = profilePassword;
      const result = await request<{ user: User }>('/users/me', { method: 'PATCH', body: JSON.stringify(changes) });
      const updated = { token: session!.token, user: result.user };
      setSession(updated);
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      setProfilePassword('');
      Alert.alert('Profile saved', 'Your account details were updated.');
    } catch (error) { Alert.alert('Could not save profile', (error as Error).message); }
    finally { setBusy(false); }
  }

  async function runSearch(currentLocation?: { latitude: number; longitude: number }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(searchDate) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(searchTime) || !/^\d+$/.test(searchHours) || Number(searchHours) < 1 || Number(searchHours) > 24) {
      return Alert.alert('Check search time', 'Enter a date (YYYY-MM-DD), time (HH:MM), and duration in hours.');
    }
    if (searchMaxPrice.trim() && (!Number.isFinite(Number(searchMaxPrice)) || Number(searchMaxPrice) < 0)) {
      return Alert.alert('Check price limit', 'Enter a non-negative maximum hourly price.');
    }
    const params = new URLSearchParams({ available: 'true', date: searchDate, time: searchTime, hours: searchHours });
    if (searchMode === 'name' && searchText.trim()) params.set('q', searchText.trim());
    if (searchVehicle !== 'Any vehicle') params.set('vehicle', searchVehicle);
    if (currentLocation) {
      params.set('lat', String(currentLocation.latitude));
      params.set('lng', String(currentLocation.longitude));
    }
    setBusy(true);
    try {
      const result = await request<{ listings: Listing[] }>(`/listings?${params.toString()}`);
      const maxPrice = searchMaxPrice.trim() ? Number(searchMaxPrice) : Infinity;
      const found = (result.listings || []).filter(item =>
        (searchVehicle === 'Motorcycle' ? 30 : item.price) <= maxPrice
      );
      setSearchResults(found);
      setSearchCenter(currentLocation || (found[0]?.lat && found[0]?.lng
        ? { latitude: found[0].lat, longitude: found[0].lng }
        : null));
      if (searchMode === 'current' && currentLocation && !found.length) {
        Alert.alert('No nearby parking', 'No approved listing within 100 metres matches your selected time.');
      }
    } catch (error) { Alert.alert('Search failed', (error as Error).message); }
    finally { setBusy(false); }
  }

  async function searchNearby() {
    setSearchMode('current');
    setTab('Search');
    setBusy(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') throw new Error('Allow location access to search within 100 metres.');
      const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      await runSearch(location.coords);
    } catch (error) {
      Alert.alert('Could not get your location', (error as Error).message);
    } finally { setBusy(false); }
  }

  async function openDirections(listing: Listing) {
    if (!listing.mapUrl) return Alert.alert('No map link', 'This listing does not have a Google Maps link.');
    try { await Linking.openURL(listing.mapUrl); }
    catch { Alert.alert('Could not open map', 'Check that a map app or browser is available on this device.'); }
  }

  function startListingEdit(listing: Listing) {
    setSelectedListing(null);
    setPhotos([]);
    setEditTarget(listing);
    setEditListingForm({
      name: listing.name, area: listing.area, address: listing.address, mapUrl: listing.mapUrl || '',
      price: String(listing.price), daily: String(listing.daily || 0), monthly: String(listing.monthly || 0),
      motorcycleMonthly: String(listing.motorcycleMonthly || 0), spaces: String(listing.spaces), total: String(listing.total),
      vehicles: (listing.vehicles || ['Car']).join(','),
      availableDate: listing.availableDate || dhakaToday(), availableFrom: listing.availableFrom || '09:00',
      availableTo: listing.availableTo || '17:00', description: listing.description || ''
    });
  }

  async function saveListingEdit() {
    if (!editTarget) return;
    setBusy(true);
    try {
      let result = await request<{ listing: Listing }>(`/owner/listings/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...editListingForm, price: Number(editListingForm.price), daily: Number(editListingForm.daily),
          monthly: Number(editListingForm.monthly), motorcycleMonthly: Number(editListingForm.motorcycleMonthly),
          spaces: Number(editListingForm.spaces), total: Number(editListingForm.total),
          vehicles: editListingForm.vehicles.split(',').filter(Boolean)
        })
      });
      if (photos.length) {
        const form = new FormData();
        photos.forEach(photo => form.append('images', { uri: photo.uri, name: photo.name, type: photo.type } as any));
        result = await request<{ listing: Listing }>(`/owner/listings/${editTarget.id}/images`, { method: 'POST', body: form });
        setPhotos([]);
      }
      setListings(items => items.map(item => item.id === editTarget.id ? result.listing : item));
      setEditTarget(null);
      Alert.alert('Listing saved', 'Your listing details were updated.');
    } catch (error) { Alert.alert('Could not save listing', (error as Error).message); }
    finally { setBusy(false); }
  }

  function deleteListing(listing: Listing) {
    Alert.alert('Delete listing?', `Delete ${listing.name}? Listings with existing bookings cannot be removed.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        try {
          await request(`/owner/listings/${listing.id}`, { method: 'DELETE' });
          setListings(items => items.filter(item => item.id !== listing.id));
          Alert.alert('Listing deleted', 'The listing was removed.');
        } catch (error) { Alert.alert('Could not delete listing', (error as Error).message); }
      } }
    ]);
  }

  function startUserEdit(user: User) {
    setUserEditTarget(user);
    setUserEditForm({ fullName: user.fullName, phone: user.phone || '', address: user.address || '', role: user.role, status: user.status || 'active', password: '' });
  }

  async function saveUserEdit() {
    if (!userEditTarget) return;
    setBusy(true);
    try {
      const result = await request<{ user: User }>(`/admin/users/${userEditTarget.id}`, {
        method: 'PATCH', body: JSON.stringify(userEditForm)
      });
      setUsers(items => items.map(item => item.id === result.user.id ? result.user : item));
      setUserEditTarget(null);
      Alert.alert('User updated', 'The account details were saved.');
    } catch (error) { Alert.alert('Could not update user', (error as Error).message); }
    finally { setBusy(false); }
  }

  function deleteUserAccount(user: User) {
    Alert.alert('Delete account?', `Delete ${user.fullName}? Accounts with listings or bookings cannot be removed.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        try {
          await request(`/admin/users/${user.id}`, { method: 'DELETE' });
          setUsers(items => items.filter(item => item.id !== user.id));
          Alert.alert('Account deleted', 'The user account was removed.');
        } catch (error) { Alert.alert('Could not delete user', (error as Error).message); }
      } }
    ]);
  }

  async function refresh() {
    setBusy(true);
    try { await loadData(); } catch (error) { Alert.alert('Could not refresh', (error as Error).message); }
    finally { setBusy(false); }
  }

  async function book(listing: Listing) {
    setBookingTarget(listing);
    setBookingDate(listing.availableDate || dhakaToday());
    setBookingTime(listing.availableFrom || '12:00');
    setBookingHours('1');
    setBookingVehicle(listing.vehicles?.[0] || 'Car');
  }

  async function confirmBooking() {
    if (!bookingTarget) return;
    const hours = Number(bookingHours);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bookingDate) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(bookingTime) || !Number.isInteger(hours) || hours < 1 || hours > 24) {
      return Alert.alert('Check your booking', 'Use a valid date (YYYY-MM-DD), time (HH:MM), and duration from 1 to 24 hours.');
    }
    setBusy(true);
    try {
      await request('/bookings', { method: 'POST', body: JSON.stringify({ listingId: bookingTarget.id, vehicle: bookingVehicle, date: bookingDate, time: bookingTime, hours }) });
      setBookingTarget(null); await loadData(); Alert.alert('Reserved', 'Your booking was saved to MongoDB.');
    } catch (error) { Alert.alert('Booking failed', (error as Error).message); }
    finally { setBusy(false); }
  }

  async function cancelBooking(booking: Booking) {
    try {
      await request(`/bookings/${encodeURIComponent(booking.id)}/cancel`, { method: 'PATCH', body: JSON.stringify({}) });
      await loadData();
      Alert.alert('Cancelled', 'The reservation time is available again.');
    } catch (error) { Alert.alert('Cancellation failed', (error as Error).message); }
  }

  async function updateBookingStatus(booking: Booking, status: 'Checked in' | 'Completed') {
    try {
      await request(`/bookings/${encodeURIComponent(booking.id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await loadData();
      Alert.alert(status, status === 'Completed' ? 'The reservation is complete and the space is available again.' : 'The booking pass was checked in.');
    } catch (error) { Alert.alert('Booking update failed', (error as Error).message); }
  }

  async function pickPhotos() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, quality: 0.8 });
    if (result.canceled) return;
    setPhotos(result.assets.slice(0, 8).map((asset, i) => ({ uri: asset.uri, name: asset.fileName || `parking-${i + 1}.jpg`, type: asset.mimeType || 'image/jpeg' })));
  }

  async function createListing() {
    if (!session?.user.phone?.trim()) {
      setTab('Profile');
      return Alert.alert('Phone required', 'Add a phone number in Profile before submitting a parking listing.');
    }
    if (!newListing.name || !newListing.area || !newListing.address || !newListing.mapUrl || !newListing.availableDate || !newListing.availableFrom || !newListing.availableTo) {
      return Alert.alert('Missing details', 'Add the listing details, availability date, from/to times, and a Google Maps link. Photos can be added now or later.');
    }
    const form = new FormData();
    Object.entries({ ...newListing, total: Number(newListing.total), spaces: Number(newListing.total) }).forEach(([key, value]) => form.append(key, String(value)));
    photos.forEach(photo => form.append('images', { uri: photo.uri, name: photo.name, type: photo.type } as any));
    setBusy(true);
    try {
      await request('/owner/listings', { method: 'POST', body: form });
      setNewListing({ name: '', area: '', address: '', mapUrl: '', price: '50', daily: '400', monthly: '8800', motorcycleMonthly: '5280', total: '1', vehicles: 'Car', availableDate: dhakaToday(), availableFrom: '09:00', availableTo: '17:00', description: '' });
      setPhotos([]); await loadData(); setTab('My listings');
      Alert.alert('Submitted', 'Your listing and photos were sent to MongoDB for admin approval.');
    } catch (error) { Alert.alert('Could not submit listing', (error as Error).message); }
    finally { setBusy(false); }
  }

  async function submitChatMessage(text: string) {
    if (chatBusy) return;
    setChatBusy(true);
    try {
      const body: { message: string; conversationId?: string; lat?: number; lng?: number } = { message: text };
      if (conversationId) body.conversationId = conversationId;
      if (searchCenter && /\b(?:near me|nearby|my location|current location|within 100 ?m)\b/i.test(text)) {
        body.lat = searchCenter.latitude;
        body.lng = searchCenter.longitude;
      }
      const result = await request<{ reply: string; source: string; conversationId: string; retryable?: boolean; matches?: Listing[] }>('/assistant/chat', {
        method: 'POST', body: JSON.stringify(body)
      });
      setConversationId(result.conversationId);
      setChat(items => [...items, {
        role: 'assistant',
        text: result.reply,
        source: result.source,
        retryMessage: result.retryable ? text : undefined,
        matches: result.matches || []
      }]);
    } catch (error) {
      setChat(items => [...items, { role: 'assistant', text: (error as Error).message, source: 'error', retryMessage: text }]);
    } finally { setChatBusy(false); }
  }

  async function sendMessage() {
    const text = message.trim(); if (!text || chatBusy) return;
    setMessage('');
    setChat(items => [...items, { role: 'user', text }]);
    await submitChatMessage(text);
  }

  async function startNewConversation() {
    const previous = conversationId;
    setChat([]);
    setConversationId('');
    setMessage('');
    if (!previous) return;
    try { await request(`/assistant/chat/${encodeURIComponent(previous)}`, { method: 'DELETE' }); }
    catch (error) { Alert.alert('New conversation started', `The previous context could not be cleared right now and will expire automatically. ${(error as Error).message}`); }
  }

  async function decideListing(listing: Listing, status: 'approved' | 'rejected') {
    try { await request(`/admin/listings/${listing.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); await loadData(); }
    catch (error) { Alert.alert('Update failed', (error as Error).message); }
  }

  if (booting) return <SafeAreaView style={styles.center}><ActivityIndicator color="#22d3ee" size="large" /></SafeAreaView>;
  if (!session) return <SafeAreaView style={styles.safe}><StatusBar style="light" /><KeyboardAvoidingView style={styles.auth} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={styles.brandRow}><Image source={require('./assets/parking-kothay-logo.png')} style={styles.logo} /><Text style={styles.brand}>PARKING KOTHAY</Text></View><Text style={styles.title}>{mode === 'login' ? 'Welcome back' : 'Create your account'}</Text>
    <Text style={styles.muted}>Find. Book. Park.</Text>
    <View style={styles.roleRow}>{(['driver', 'owner', 'admin'] as const).map(role => <Pressable key={role} disabled={mode === 'register' && role === 'admin'} onPress={() => setAuthRole(role)} style={[styles.roleChip, authRole === role && styles.selected, mode === 'register' && role === 'admin' && { opacity: 0.4 }]}><Text style={styles.text}>{role === 'driver' ? 'Book parking' : role === 'owner' ? 'List parking' : 'Admin sign in'}</Text></Pressable>)}</View>
    <ScrollView keyboardShouldPersistTaps="handled" style={{ width: '100%' }}>
      {mode === 'register' && <Field label="Full name" value={name} onChangeText={setName} placeholder="Your name" />}
      {mode === 'register' && <Field label={authRole === 'owner' ? 'Phone number (required)' : 'Phone number (optional)'} value={phone} onChangeText={setPhone} placeholder="+880…" keyboardType="phone-pad" />}
      <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" />
      <Field label="Password" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secureTextEntry />
      <Button title={busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'} onPress={authenticate} disabled={busy} />
      <Pressable onPress={() => { const next = mode === 'login' ? 'register' : 'login'; setMode(next); if (next === 'register' && authRole === 'admin') setAuthRole('driver'); }}><Text style={styles.link}>{mode === 'login' ? 'New here? Create an account' : 'Already registered? Sign in'}</Text></Pressable>
      <Text style={styles.hint}>Administrator accounts are created with the project seed script.</Text>
    </ScrollView>
  </KeyboardAvoidingView></SafeAreaView>;

  const role = session.user.role;
  const tabs = role === 'driver' ? ['Overview', 'Parking', 'Search', 'Bookings', 'Check-in / Check-out', 'SmartGuide', 'Profile'] : role === 'owner' ? ['Overview', 'My listings', 'Add parking', 'Earnings', 'SmartGuide', 'Profile'] : ['Overview', 'Users', 'Listings', 'All listed parking spots', 'Bookings', 'Profile'];
  const visibleListings = listings.filter(item => role === 'admin' || item.verified || item.status === 'approved' || role === 'owner');
  const tabListings = role === 'admin' && tab === 'All listed parking spots' ? visibleListings.filter(item => item.status === 'approved') : visibleListings;
  const totalCapacity = listings.reduce((sum, item) => sum + item.total, 0);
  const availableCapacity = listings.reduce((sum, item) => sum + item.spaces, 0);
  const ownerEarnings = bookings.filter(item => item.status !== 'Cancelled').reduce((sum, item) => sum + item.total, 0);
  return <SafeAreaView style={styles.safe}><StatusBar style="light" />
    <View style={styles.top}><View style={styles.brandRow}><Image source={require('./assets/parking-kothay-logo.png')} style={styles.logo} /><View><Text style={styles.brand}>PARKING KOTHAY</Text><Text style={styles.muted}>Hi, {session.user.fullName}</Text></View></View><Pressable onPress={refresh} style={styles.refresh}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.text}>Refresh</Text>}</Pressable></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs}>{tabs.map(item => <Pressable key={item} onPress={() => setTab(item)} style={[styles.tab, tab === item && styles.tabActive]}><Text style={styles.tabText}>{item}</Text></Pressable>)}</ScrollView>
    {tab === 'Overview' && <ScrollView contentContainerStyle={styles.form}>
      <Text style={styles.title}>{role === 'driver' ? 'Driver overview' : role === 'owner' ? 'Parking owner overview' : 'Admin overview'}</Text>
      {role === 'driver' && <><View style={styles.cardInner}><Text style={styles.label}>Total bookings</Text><Text style={styles.earnings}>{bookings.length}</Text><Text style={styles.muted}>{bookings.filter(item => item.status === 'Upcoming').length} upcoming · {bookings.filter(item => item.status === 'Completed').length} completed · ৳{bookings.filter(item => item.status !== 'Cancelled').reduce((sum, item) => sum + item.total, 0)} booking value</Text></View><Button title="Find parking" onPress={() => setTab('Search')} /><Button title="View bookings" secondary onPress={() => setTab('Bookings')} /></>}
      {role === 'owner' && <><View style={styles.cardInner}><Text style={styles.label}>Total earnings</Text><Text style={styles.earnings}>৳{ownerEarnings}</Text><Text style={styles.muted}>{availableCapacity} of {totalCapacity} parking spaces available across your listings.</Text></View><Button title="Add parking listing" onPress={() => setTab('Add parking')} /><Button title="View earnings" secondary onPress={() => setTab('Earnings')} /></>}
      {role === 'admin' && <><View style={styles.cardInner}><Text style={styles.label}>Platform status</Text><Text style={styles.text}>{users.length} user accounts · {listings.filter(item => item.status === 'approved').length} active listings</Text><Text style={styles.muted}>{listings.filter(item => item.status === 'pending').length} listings awaiting review · {bookings.length} bookings</Text></View><Button title="Review listings" onPress={() => setTab('Listings')} /><Button title="Manage users" secondary onPress={() => setTab('Users')} /></>}
    </ScrollView>}
    {tab === 'Parking' || tab === 'My listings' || tab === 'Listings' || tab === 'All listed parking spots' ? <FlatList data={tabListings} keyExtractor={item => item.id} contentContainerStyle={styles.list} ListEmptyComponent={<Text style={styles.muted}>No listings here yet.</Text>} renderItem={({ item }) => <View style={styles.card}>
      {!!(item.img || item.images?.[0]?.url) && <Image source={{ uri: item.img || item.images?.[0]?.url }} style={styles.listingImage} />}
      <View style={styles.cardInner}><View style={styles.row}><Text style={styles.cardTitle}>{item.name}</Text><Text style={[styles.badge, item.status === 'pending' ? styles.pending : styles.approved]}>{item.status || 'approved'}</Text></View>
        <Text style={styles.muted}>{item.area} · {item.address}</Text><Text style={styles.text}>৳{item.price}/hour · {item.spaces}/{item.total} spaces · {(item.vehicles || []).join(', ')}</Text><Text style={styles.muted}>{item.availableDate || 'Date not set'} · {item.hours || 'Time not set'}</Text>
        {role === 'admin' && tab === 'All listed parking spots' && <Text style={styles.muted}>Booked by: {bookings.filter(booking => booking.listingId === item.id).map(booking => `${booking.driverName || 'Unknown user'} · ${booking.date} (${booking.status})`).join(', ') || 'No bookings yet'}</Text>}
        <View style={styles.row}><Button title="View details" secondary onPress={() => setSelectedListing(item)} />{role === 'driver' && <Button title="Book parking" onPress={() => book(item)} disabled={item.spaces < 1} />}</View>
        {role === 'owner' && <View style={styles.row}><Button title="Edit listing" secondary onPress={() => startListingEdit(item)} /><Button title="Delete listing" secondary onPress={() => deleteListing(item)} /></View>}
        {role === 'admin' && item.status === 'pending' && <View style={styles.row}><Button title="Approve" onPress={() => decideListing(item, 'approved')} /><Button title="Reject" secondary onPress={() => decideListing(item, 'rejected')} /></View>}
      </View></View>} /> : null}
    {tab === 'Search' && <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Find available parking</Text>
      <View style={styles.roleRow}><Pressable onPress={() => setSearchMode('name')} style={[styles.roleChip, searchMode === 'name' && styles.selected]}><Text style={styles.text}>Search by place</Text></Pressable><Pressable onPress={() => setSearchMode('current')} style={[styles.roleChip, searchMode === 'current' && styles.selected]}><Text style={styles.text}>Within 100 m</Text></Pressable></View>
      {searchMode === 'name' && <Field label="Location or parking name" value={searchText} onChangeText={setSearchText} placeholder="Gulshan, Dhanmondi…" />}
      <Field label="Date (YYYY-MM-DD)" value={searchDate} onChangeText={setSearchDate} placeholder="2026-12-17" />
      <Field label="Arrival time (HH:MM)" value={searchTime} onChangeText={setSearchTime} placeholder="10:00" />
      <Field label="Duration in hours" value={searchHours} onChangeText={setSearchHours} keyboardType="number-pad" />
      <Field label="Maximum price per hour (optional)" value={searchMaxPrice} onChangeText={setSearchMaxPrice} keyboardType="number-pad" placeholder="Any price" />
      <Text style={styles.label}>Vehicle</Text><View style={styles.roleRow}>{['Any vehicle', 'Car', 'Motorcycle', 'SUV'].map(vehicle => <Pressable key={vehicle} onPress={() => setSearchVehicle(vehicle)} style={[styles.roleChip, searchVehicle === vehicle && styles.selected]}><Text style={styles.text}>{vehicle}</Text></Pressable>)}</View>
      <Button title={busy ? 'Searching…' : searchMode === 'current' ? 'Use my location and search' : 'Search parking'} onPress={() => searchMode === 'current' ? searchNearby() : runSearch()} disabled={busy} />
      {searchCenter && <MapView key={`${searchCenter.latitude},${searchCenter.longitude}`} style={styles.map} initialRegion={{ ...searchCenter, latitudeDelta: 0.004, longitudeDelta: 0.004 }}>
        {searchMode === 'current' && <><Marker coordinate={searchCenter} title="Your current location" pinColor="#22d3ee" /><Circle center={searchCenter} radius={100} strokeColor="#22d3ee" fillColor="#22d3ee22" /></>}
        {searchResults.filter((item): item is Listing & { lat: number; lng: number } => typeof item.lat === 'number' && typeof item.lng === 'number').map(item => <Marker key={item.id} coordinate={{ latitude: item.lat, longitude: item.lng }} title={item.name} description={`${item.distanceMeters ?? ''} m · ৳${item.price}/hour`} onPress={() => setSelectedListing(item)} />)}
      </MapView>}
      {searchResults.map(item => <View key={item.id} style={styles.card}>
        {!!(item.img || item.images?.[0]?.url) && <Image source={{ uri: item.img || item.images?.[0]?.url }} style={styles.listingImage} />}
        <View style={styles.cardInner}><Text style={styles.cardTitle}>{item.name}</Text><Text style={styles.muted}>{item.area}{Number.isFinite(item.distanceMeters) ? ` · ${item.distanceMeters} m away` : ''}</Text><Text style={styles.text}>৳{item.price}/hour · {item.spaces} available · {item.availableDate} · {item.hours}</Text><View style={styles.row}><Button title="Details" secondary onPress={() => setSelectedListing(item)} /><Button title="Book" onPress={() => book(item)} /></View></View>
      </View>)}
      {!searchResults.length && <Text style={styles.muted}>Choose a search method and time, then search to see matching approved listings.</Text>}
    </ScrollView>}
    {tab === 'Bookings' && <FlatList data={bookings} keyExtractor={item => item.id} contentContainerStyle={styles.list} ListEmptyComponent={<Text style={styles.muted}>No bookings yet.</Text>} renderItem={({ item }) => <View style={styles.cardInner}><Text style={styles.cardTitle}>{item.listingName || item.id}</Text><Text style={styles.muted}>{item.id} · {item.date} · {item.time} · {item.hours} hour(s)</Text><Text style={styles.text}>৳{item.total} · {item.status}</Text>{role === 'driver' && <Button title="View parking pass" secondary onPress={() => setPassTarget(item)} />}{role === 'driver' && item.status === 'Upcoming' && <Button title="Cancel reservation" secondary onPress={() => cancelBooking(item)} disabled={busy} />}</View>} />}
    {tab === 'Check-in / Check-out' && <FlatList data={bookings.filter(item => item.status === 'Upcoming' || item.status === 'Checked in')} keyExtractor={item => item.id} contentContainerStyle={styles.list} ListEmptyComponent={<Text style={styles.muted}>No active parking sessions.</Text>} renderItem={({ item }) => <View style={styles.cardInner}><Text style={styles.cardTitle}>{item.listingName || item.id}</Text><Text style={styles.muted}>{item.id} · {item.date} · {item.time} · {item.hours} hour(s)</Text><Text style={styles.text}>{item.status}</Text>{item.status === 'Upcoming' && <Button title="Check in" onPress={() => updateBookingStatus(item, 'Checked in')} disabled={busy} />}{item.status === 'Checked in' && <Button title="Check out" secondary onPress={() => updateBookingStatus(item, 'Completed')} disabled={busy} />}</View>} />}
    {tab === 'Earnings' && <ScrollView contentContainerStyle={styles.form}><Text style={styles.title}>Earnings</Text><View style={styles.cardInner}><Text style={styles.muted}>Total earnings from non-cancelled bookings</Text><Text style={styles.earnings}>৳{bookings.filter(item => item.status !== 'Cancelled').reduce((total, item) => total + item.total, 0)}</Text><Text style={styles.muted}>Gross booking value for your listings. Payments are collected directly; online settlement is not recorded here.</Text></View><Text style={styles.label}>Booking breakdown</Text>{bookings.filter(item => item.status !== 'Cancelled').map(item => <View key={item.id} style={styles.cardInner}><Text style={styles.cardTitle}>{item.listingName || item.id}</Text><Text style={styles.muted}>{item.date} · {item.status}</Text><Text style={styles.text}>৳{item.total}</Text></View>)}</ScrollView>}
    {tab === 'Add parking' && !session.user.phone?.trim() && <View style={styles.form}><Text style={styles.title}>Phone number required</Text><Text style={styles.muted}>Add a phone number in Profile before submitting a parking listing.</Text><Button title="Open profile" onPress={() => setTab('Profile')} /></View>}
    {tab === 'Add parking' && !!session.user.phone?.trim() && <ScrollView contentContainerStyle={styles.form}>
      <Text style={styles.title}>List a parking spot</Text>
      <Field label="Listing name" value={newListing.name} onChangeText={name => setNewListing(v => ({ ...v, name }))} placeholder="Parking name" />
      <Field label="Area" value={newListing.area} onChangeText={area => setNewListing(v => ({ ...v, area }))} placeholder="Gulshan 1" />
      <Field label="Address" value={newListing.address} onChangeText={address => setNewListing(v => ({ ...v, address }))} placeholder="Street and area" />
      <Field label="Google Maps share link" value={newListing.mapUrl} onChangeText={mapUrl => setNewListing(v => ({ ...v, mapUrl }))} placeholder="https://maps.app.goo.gl/…" autoCapitalize="none" />
      <Field label="Car / SUV hourly rate (max ৳50)" value={newListing.price} onChangeText={price => setNewListing(v => ({ ...v, price }))} keyboardType="number-pad" />
      <Field label="Daily rate (৳)" value={newListing.daily} onChangeText={daily => setNewListing(v => ({ ...v, daily }))} keyboardType="number-pad" />
      <Field label="Car / SUV monthly rate (৳)" value={newListing.monthly} onChangeText={monthly => setNewListing(v => ({ ...v, monthly }))} keyboardType="number-pad" />
      <Field label="Motorcycle monthly rate (৳)" value={newListing.motorcycleMonthly} onChangeText={motorcycleMonthly => setNewListing(v => ({ ...v, motorcycleMonthly }))} keyboardType="number-pad" />
      <Field label="Capacity" value={newListing.total} onChangeText={total => setNewListing(v => ({ ...v, total }))} keyboardType="number-pad" />
      <Field label="Availability date (YYYY-MM-DD)" value={newListing.availableDate} onChangeText={availableDate => setNewListing(v => ({ ...v, availableDate }))} placeholder="2026-12-17" />
      <Field label="Available from (HH:MM)" value={newListing.availableFrom} onChangeText={availableFrom => setNewListing(v => ({ ...v, availableFrom }))} placeholder="09:00" />
      <Field label="Available until (HH:MM)" value={newListing.availableTo} onChangeText={availableTo => setNewListing(v => ({ ...v, availableTo }))} placeholder="17:00" />
      <Text style={styles.label}>Vehicle types</Text><View style={styles.roleRow}>{(['Car', 'Motorcycle', 'SUV'] as const).map(vehicle => {
        const selectedVehicles = newListing.vehicles.split(',').filter(Boolean);
        const selected = selectedVehicles.includes(vehicle);
        return <Pressable key={vehicle} onPress={() => setNewListing(v => {
          const current = v.vehicles.split(',').filter(Boolean);
          const next = current.includes(vehicle) ? current.filter(item => item !== vehicle) : [...current, vehicle];
          return { ...v, vehicles: next.length ? next.join(',') : vehicle };
        })} style={[styles.roleChip, selected && styles.selected]}><Text style={styles.text}>{vehicle}</Text></Pressable>;
      })}</View>
      <Field label="Description" value={newListing.description} onChangeText={description => setNewListing(v => ({ ...v, description }))} multiline placeholder="Parking access and nearby landmarks" />
      <Button title={`Choose photos (${photos.length}/8)`} secondary onPress={pickPhotos} />
      <View style={styles.photoRow}>{photos.map(photo => <Image key={photo.uri} source={{ uri: photo.uri }} style={styles.photoPreview} />)}</View>
      <Button title="Submit for admin approval" onPress={createListing} disabled={busy} />
    </ScrollView>}
    {tab === 'Users' && <ScrollView contentContainerStyle={styles.form}><Text style={styles.title}>User directory</Text><Text style={styles.muted}>Choose which type of account to view.</Text><View style={styles.roleRow}>{(['all', 'driver', 'owner', 'admin'] as const).map(item => <Pressable key={item} onPress={() => setUserRoleFilter(item)} style={[styles.roleChip, userRoleFilter === item && styles.selected]}><Text style={styles.text}>{item === 'all' ? 'All' : item === 'owner' ? 'Owners' : item === 'admin' ? 'Admins' : 'Drivers'}</Text></Pressable>)}</View>{users.filter(item => userRoleFilter === 'all' || item.role === userRoleFilter).map(item => <View key={item.id} style={styles.cardInner}><Text style={styles.cardTitle}>{item.fullName} · {item.role}</Text><Text style={styles.muted}>{item.email}</Text><Text style={styles.text}>Phone: {item.phone || 'Not provided'}</Text><Text style={styles.text}>Address: {item.address || 'Not provided'}</Text><Text style={styles.muted}>Status: {item.status || 'unknown'} · Joined {item.createdAt ? new Date(item.createdAt).toLocaleDateString() : 'date unavailable'}</Text>{role === 'admin' && <View style={styles.row}><Button title="Edit account" secondary onPress={() => startUserEdit(item)} /><Button title="Delete account" secondary onPress={() => deleteUserAccount(item)} /></View>}</View>)}</ScrollView>}
    {tab === 'SmartGuide' && <KeyboardAvoidingView style={styles.chat} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.chatHeading}><Text style={styles.cardTitle}>SmartGuide · project data and app help</Text><Button title="New chat" secondary onPress={startNewConversation} disabled={chatBusy} /></View>
      <FlatList data={chat} keyExtractor={(_, index) => String(index)} renderItem={({ item }) => <View style={[styles.bubble, item.role === 'user' && styles.userBubble]}>
        <Text style={styles.text}>{item.text}</Text>
        {!!item.source && <Text style={styles.chatSource}>{item.source === 'live' ? 'Live project data · availability may change' : item.source === 'ai_guidance' ? 'AI-assisted app guidance' : item.source === 'fallback' ? 'Fallback guidance · live data may be unavailable' : item.source === 'error' ? 'Request error' : 'App guidance'}</Text>}
        {!!item.matches?.length && item.matches.map(listing => <View key={listing.id} style={styles.chatMatch}>
          <Text style={styles.cardTitle}>{listing.name}</Text>
          <Text style={styles.muted}>{listing.area} · ৳{listing.ratePerHour ?? listing.price}/hour · {listing.spaces} matching space(s)</Text>
          {!!listing.availableDate && <Text style={styles.muted}>{listing.availableDate} · {listing.hours}</Text>}
          <View style={styles.row}><Button title="View listing" secondary onPress={() => setSelectedListing(listing)} />{role === 'driver' && <Button title="Continue to booking" onPress={() => book(listing)} />}</View>
        </View>)}
        {!!item.retryMessage && <Button title="Retry" secondary onPress={() => submitChatMessage(item.retryMessage || '')} disabled={chatBusy} />}
      </View>} ListEmptyComponent={<Text style={styles.muted}>Ask about your booking or a listing, or tell me an area, vehicle, date, arrival time, and duration.</Text>} />
      {chatBusy && <View style={styles.typing}><ActivityIndicator color="#22d3ee" /><Text style={styles.muted}>SmartGuide is checking project guidance and current data…</Text></View>}
      <View style={styles.chatInput}><TextInput style={[styles.input, { flex: 1 }]} value={message} onChangeText={setMessage} onSubmitEditing={sendMessage} editable={!chatBusy} maxLength={1000} accessibilityLabel="Message SmartGuide" placeholder="Ask in English, Bangla, or Banglish…" placeholderTextColor="#74839a" /><Button title={chatBusy ? 'Wait…' : 'Send'} onPress={sendMessage} disabled={chatBusy || !message.trim()} /></View>
    </KeyboardAvoidingView>}
    {tab === 'Profile' && <ScrollView contentContainerStyle={styles.form}><Text style={styles.title}>Profile</Text><Text style={styles.muted}>{session.user.email} · {session.user.role}</Text><Field label="Full name" value={profileName} onChangeText={setProfileName} />
      <Field label={role === 'owner' ? 'Phone number (required to list parking)' : 'Phone number'} value={profilePhone} onChangeText={setProfilePhone} keyboardType="phone-pad" />
      <Field label="Address" value={profileAddress} onChangeText={setProfileAddress} />
      <Field label="New password (leave blank to keep current)" value={profilePassword} onChangeText={setProfilePassword} secureTextEntry />
      <Button title={busy ? 'Saving…' : 'Save profile'} onPress={saveProfile} disabled={busy} />
      <Field label="API base URL (saved on this device)" value={apiUrl} onChangeText={setApiUrl} autoCapitalize="none" placeholder="http://192.168.1.10:3000/api" /><Button title="Save API address" secondary onPress={saveApiUrl} /><Button title="Sign out" secondary onPress={signOut} /></ScrollView>}
    <Modal visible={!!selectedListing} transparent animationType="slide" onRequestClose={() => setSelectedListing(null)}>
      <View style={styles.modalBackdrop}><ScrollView style={styles.modalCard}>
        {selectedListing && <>
          {!!(selectedListing.img || selectedListing.images?.[0]?.url) && <Image source={{ uri: selectedListing.img || selectedListing.images?.[0]?.url }} style={styles.listingImage} />}
          <Text style={styles.title}>{selectedListing.name}</Text><Text style={styles.muted}>{selectedListing.address} · {selectedListing.area}</Text>
          <Text style={styles.text}>৳{selectedListing.price}/hour · {selectedListing.spaces} spaces · {(selectedListing.vehicles || []).join(', ')}</Text>
          <Text style={styles.text}>Availability: {selectedListing.availableDate || 'Not set'} · {selectedListing.hours || 'Not set'}</Text>
          <Text style={styles.muted}>{selectedListing.description || 'No additional description.'}</Text>
          {role === 'admin' && <Text style={styles.muted}>Booked by: {bookings.filter(item => item.listingId === selectedListing.id).map(item => `${item.driverName || 'Unknown user'} · ${item.date} (${item.status})`).join(', ') || 'No bookings yet'}</Text>}
          <Button title="Open directions" secondary onPress={() => openDirections(selectedListing)} />
          {role === 'driver' && <Button title="Book this parking" onPress={() => { const listing = selectedListing; setSelectedListing(null); book(listing); }} />}
          {role === 'owner' && <Button title="Edit listing" secondary onPress={() => startListingEdit(selectedListing)} />}
          {role === 'admin' && <Button title="Edit listing" secondary onPress={() => startListingEdit(selectedListing)} />}
          {role === 'admin' && selectedListing.status === 'pending' && <View style={styles.row}><Button title="Approve" onPress={() => decideListing(selectedListing, 'approved')} /><Button title="Reject" secondary onPress={() => decideListing(selectedListing, 'rejected')} /></View>}
          <Button title="Close" secondary onPress={() => setSelectedListing(null)} />
        </>}
      </ScrollView></View>
    </Modal>
    <Modal visible={!!editTarget} transparent animationType="slide" onRequestClose={() => setEditTarget(null)}>
      <View style={styles.modalBackdrop}><ScrollView style={styles.modalCard}>
        <Text style={styles.title}>Edit listing</Text>
        <Field label="Name" value={editListingForm.name} onChangeText={name => setEditListingForm(form => ({ ...form, name }))} />
        <Field label="Area" value={editListingForm.area} onChangeText={area => setEditListingForm(form => ({ ...form, area }))} />
        <Field label="Address" value={editListingForm.address} onChangeText={address => setEditListingForm(form => ({ ...form, address }))} />
        <Field label="Google Maps link" value={editListingForm.mapUrl} onChangeText={mapUrl => setEditListingForm(form => ({ ...form, mapUrl }))} autoCapitalize="none" />
        <Field label="Hourly rate" value={editListingForm.price} onChangeText={price => setEditListingForm(form => ({ ...form, price }))} keyboardType="number-pad" />
        <Field label="Daily rate" value={editListingForm.daily} onChangeText={daily => setEditListingForm(form => ({ ...form, daily }))} keyboardType="number-pad" />
        <Field label="Car/SUV monthly rate" value={editListingForm.monthly} onChangeText={monthly => setEditListingForm(form => ({ ...form, monthly }))} keyboardType="number-pad" />
        <Field label="Motorcycle monthly rate" value={editListingForm.motorcycleMonthly} onChangeText={motorcycleMonthly => setEditListingForm(form => ({ ...form, motorcycleMonthly }))} keyboardType="number-pad" />
        <Field label="Available spaces" value={editListingForm.spaces} onChangeText={spaces => setEditListingForm(form => ({ ...form, spaces }))} keyboardType="number-pad" />
        <Field label="Total capacity" value={editListingForm.total} onChangeText={total => setEditListingForm(form => ({ ...form, total }))} keyboardType="number-pad" />
        <Text style={styles.label}>Vehicle types</Text><View style={styles.roleRow}>{(['Car', 'Motorcycle', 'SUV'] as const).map(vehicle => {
          const current = editListingForm.vehicles.split(',').filter(Boolean);
          const selected = current.includes(vehicle);
          return <Pressable key={vehicle} onPress={() => setEditListingForm(form => {
            const values = form.vehicles.split(',').filter(Boolean);
            const next = values.includes(vehicle) ? values.filter(item => item !== vehicle) : [...values, vehicle];
            return { ...form, vehicles: next.length ? next.join(',') : vehicle };
          })} style={[styles.roleChip, selected && styles.selected]}><Text style={styles.text}>{vehicle}</Text></Pressable>;
        })}</View>
        <Field label="Availability date (YYYY-MM-DD)" value={editListingForm.availableDate} onChangeText={availableDate => setEditListingForm(form => ({ ...form, availableDate }))} />
        <Field label="Available from (HH:MM)" value={editListingForm.availableFrom} onChangeText={availableFrom => setEditListingForm(form => ({ ...form, availableFrom }))} />
        <Field label="Available until (HH:MM)" value={editListingForm.availableTo} onChangeText={availableTo => setEditListingForm(form => ({ ...form, availableTo }))} />
        <Field label="Description" value={editListingForm.description} onChangeText={description => setEditListingForm(form => ({ ...form, description }))} multiline />
        <Button title={`Add photos (${photos.length}/8)`} secondary onPress={pickPhotos} />
        <View style={styles.photoRow}>{photos.map(photo => <Image key={photo.uri} source={{ uri: photo.uri }} style={styles.photoPreview} />)}</View>
        <View style={styles.row}><Button title="Save changes" onPress={saveListingEdit} disabled={busy} /><Button title="Cancel" secondary onPress={() => setEditTarget(null)} /></View>
      </ScrollView></View>
    </Modal>
    <Modal visible={!!passTarget} transparent animationType="slide" onRequestClose={() => setPassTarget(null)}>
      <View style={styles.modalBackdrop}><View style={styles.modalCard}><Text style={styles.title}>Digital parking pass</Text>
        {passTarget && <><Text style={styles.cardTitle}>{passTarget.listingName || 'Parking reservation'}</Text><Text style={styles.muted}>Booking ID: {passTarget.id}</Text><Text style={styles.text}>{passTarget.date} · {passTarget.time} · {passTarget.hours} hour(s)</Text><Text style={styles.text}>{passTarget.vehicle} · ৳{passTarget.total}</Text><View style={styles.qr}><QRCode value={JSON.stringify({ booking: passTarget.id, listing: passTarget.listingId })} size={160} /></View></>}
        <Button title="Close pass" secondary onPress={() => setPassTarget(null)} />
      </View></View>
    </Modal>
    <Modal visible={!!userEditTarget} transparent animationType="slide" onRequestClose={() => setUserEditTarget(null)}>
      <View style={styles.modalBackdrop}><ScrollView style={styles.modalCard}>
        <Text style={styles.title}>Edit user account</Text>
        <Field label="Full name" value={userEditForm.fullName} onChangeText={fullName => setUserEditForm(form => ({ ...form, fullName }))} />
        <Field label="Phone" value={userEditForm.phone} onChangeText={phone => setUserEditForm(form => ({ ...form, phone }))} keyboardType="phone-pad" />
        <Field label="Address" value={userEditForm.address} onChangeText={address => setUserEditForm(form => ({ ...form, address }))} />
        <Field label="Reset password (optional)" value={userEditForm.password} onChangeText={password => setUserEditForm(form => ({ ...form, password }))} secureTextEntry />
        <Text style={styles.label}>Account role</Text><View style={styles.roleRow}>{(['driver', 'owner', 'admin'] as const).map(item => <Pressable key={item} onPress={() => setUserEditForm(form => ({ ...form, role: item }))} style={[styles.roleChip, userEditForm.role === item && styles.selected]}><Text style={styles.text}>{item}</Text></Pressable>)}</View>
        <Text style={styles.label}>Account status</Text><View style={styles.roleRow}>{(['active', 'suspended'] as const).map(item => <Pressable key={item} onPress={() => setUserEditForm(form => ({ ...form, status: item }))} style={[styles.roleChip, userEditForm.status === item && styles.selected]}><Text style={styles.text}>{item}</Text></Pressable>)}</View>
        <View style={styles.row}><Button title="Save user" onPress={saveUserEdit} disabled={busy} /><Button title="Cancel" secondary onPress={() => setUserEditTarget(null)} /></View>
      </ScrollView></View>
    </Modal>
    <Modal visible={!!bookingTarget} transparent animationType="slide" onRequestClose={() => setBookingTarget(null)}>
      <View style={styles.modalBackdrop}><View style={styles.modalCard}><Text style={styles.title}>Reserve {bookingTarget?.name}</Text>
        <Field label="Date (YYYY-MM-DD)" value={bookingDate} onChangeText={setBookingDate} placeholder="2026-12-12" />
        <Field label="Arrival time (24 hour, HH:MM)" value={bookingTime} onChangeText={setBookingTime} placeholder="12:00" />
        <Field label="Duration (hours, 1–24)" value={bookingHours} onChangeText={setBookingHours} keyboardType="number-pad" />
        <Text style={styles.label}>Vehicle</Text><View style={styles.roleRow}>{(bookingTarget?.vehicles || ['Car']).map(vehicle => <Pressable key={vehicle} onPress={() => setBookingVehicle(vehicle)} style={[styles.roleChip, bookingVehicle === vehicle && styles.selected]}><Text style={styles.text}>{vehicle}</Text></Pressable>)}</View>
        <View style={styles.row}><Button title="Confirm booking" onPress={confirmBooking} disabled={busy} /><Button title="Cancel" secondary onPress={() => setBookingTarget(null)} /></View>
      </View></View>
    </Modal>
    <Text style={styles.footer}>MongoDB backed · {role === 'admin' ? 'Admin workspace' : role === 'owner' ? 'Owner workspace' : 'Driver workspace'}</Text>
  </SafeAreaView>;
}

function Button({ title, onPress, secondary = false, disabled = false }: { title: string; onPress: () => void; secondary?: boolean; disabled?: boolean }) {
  return <Pressable onPress={onPress} disabled={disabled} style={[styles.button, secondary && styles.buttonSecondary, disabled && { opacity: 0.55 }]}><Text style={styles.buttonText}>{title}</Text></Pressable>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0b1120' }, center: { flex: 1, backgroundColor: '#0b1120', alignItems: 'center', justifyContent: 'center' },
  auth: { flex: 1, padding: 24, paddingTop: 60, alignItems: 'center' }, top: { padding: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 }, logo: { width: 42, height: 42 },
  brand: { color: '#22d3ee', fontWeight: '900', letterSpacing: 2, fontSize: 13 }, title: { color: '#f8fafc', fontSize: 26, fontWeight: '800', marginTop: 16, marginBottom: 6 },
  muted: { color: '#94a3b8', marginTop: 5, lineHeight: 20 }, text: { color: '#e5edf8', lineHeight: 21 }, hint: { color: '#74839a', fontSize: 12, textAlign: 'center', marginTop: 16 },
  roleRow: { flexDirection: 'row', gap: 10, marginVertical: 20 }, roleChip: { padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#26354d' }, selected: { borderColor: '#22d3ee', backgroundColor: '#133247' },
  fieldWrap: { marginBottom: 13, width: '100%' }, label: { color: '#bac7d7', fontWeight: '700', fontSize: 12, marginBottom: 6 }, input: { backgroundColor: '#111b2e', borderWidth: 1, borderColor: '#26354d', color: '#f8fafc', borderRadius: 10, padding: 12, minHeight: 45 }, multiline: { minHeight: 80, textAlignVertical: 'top' },
  button: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2563eb', padding: 13, borderRadius: 10, marginTop: 10 }, buttonSecondary: { backgroundColor: '#1e293b', borderWidth: 1, borderColor: '#3a4a61' }, buttonText: { color: '#fff', fontWeight: '800', textAlign: 'center' },
  link: { color: '#67c7ff', marginTop: 18, textAlign: 'center', fontWeight: '700' }, refresh: { padding: 10 }, tabs: { maxHeight: 48, paddingHorizontal: 10, paddingBottom: 8, borderBottomWidth: 1, borderColor: '#26354d' }, tab: { paddingVertical: 10, paddingHorizontal: 9, borderRadius: 9, marginRight: 4 }, tabActive: { backgroundColor: '#1e3a5f' }, tabText: { color: '#d7e2f0', fontWeight: '700', fontSize: 12 },
  list: { padding: 14, gap: 12 }, card: { backgroundColor: '#111b2e', borderRadius: 14, borderWidth: 1, borderColor: '#26354d', overflow: 'hidden' }, cardInner: { backgroundColor: '#111b2e', padding: 15, borderBottomWidth: 1, borderColor: '#26354d' }, cardTitle: { color: '#f8fafc', fontWeight: '800', fontSize: 16, flex: 1 }, listingImage: { width: '100%', height: 165, backgroundColor: '#18283f' }, row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 8 }, badge: { fontSize: 10, color: '#fff', paddingVertical: 5, paddingHorizontal: 8, borderRadius: 12, overflow: 'hidden', textTransform: 'uppercase' }, pending: { backgroundColor: '#855d1c' }, approved: { backgroundColor: '#17643c' },
  form: { padding: 18 }, map: { height: 280, borderRadius: 14, marginVertical: 14, overflow: 'hidden' }, earnings: { color: '#f8fafc', fontSize: 34, fontWeight: '900', marginVertical: 12 }, qr: { alignItems: 'center', padding: 20, backgroundColor: '#fff', borderRadius: 14, marginVertical: 18 }, photoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }, photoPreview: { width: 64, height: 64, borderRadius: 8 }, chat: { flex: 1, padding: 14 }, chatHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }, bubble: { padding: 12, marginVertical: 5, backgroundColor: '#172338', borderRadius: 12, maxWidth: '90%', alignSelf: 'flex-start' }, userBubble: { alignSelf: 'flex-end', backgroundColor: '#1e3a5f' }, chatMatch: { padding: 10, marginTop: 8, backgroundColor: '#0b1120', borderRadius: 10, borderWidth: 1, borderColor: '#26354d' }, chatSource: { color: '#9eb0c5', fontSize: 10, marginTop: 8 }, typing: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 }, chatInput: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingTop: 10 }, modalBackdrop: { flex: 1, backgroundColor: '#000a', justifyContent: 'center', padding: 18 }, modalCard: { backgroundColor: '#0b1120', padding: 20, borderRadius: 16, borderWidth: 1, borderColor: '#26354d' }, footer: { color: '#60718a', textAlign: 'center', fontSize: 10, padding: 8 }
});
