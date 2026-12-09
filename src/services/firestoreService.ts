import {
  collection,
  deleteDoc,
  doc,
  DocumentReference,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  AdminSecurityConfig,
  BLUEPRINT_LIMITS,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PHONE,
  BOOTSTRAP_ADMIN_PHONE_DIGITS,
  CashAdjustment,
  CashAdjustmentType,
  CashClosingIngredientUsage,
  CashClosingMotoboySummary,
  ChatChannel,
  FinanceSettings,
  FulfillmentType,
  InventoryItem,
  LEGACY_REMOVED_ADMIN_EMAILS,
  MeasureUnit,
  MenuItem,
  MotoboyExpense,
  MotoboyExpenseCategory,
  MotoboyExpenseSource,
  NotificationType,
  Order,
  OrderReview,
  OrderStatus,
  PaymentMethod,
  SavedAddressEntry,
  StockMovement,
  StockMovementType,
  UserPrivateInfo,
  UserProfile,
  UserRole,
} from '../types';
import {
  createSafeId,
  formatCPF,
  formatPhone,
  INITIAL_FINANCE_SETTINGS,
  INITIAL_INVENTORY,
  INITIAL_MENU_ITEMS,
  LEGACY_V1_MENU_IDS,
} from '../data/seedData';
import {
  clampStockQuantity,
  convertLegacyGramItemToKg,
  getInventoryDeductionAmount,
  getRecipeIngredientCost,
} from '../utils/inventoryUnits';
import { normalizeOpeningHours } from '../utils/storeHours';
import { isWithinOperationalDay } from '../utils/operationalDay';

function clampStr(val: string | undefined, max: number): string {
  return (val || '').trim().slice(0, max);
}

function sanitizeSavedAddresses(entries?: SavedAddressEntry[]): SavedAddressEntry[] {
  if (!Array.isArray(entries)) return [];
  const seenAddresses = new Set<string>();
  const result: SavedAddressEntry[] = [];
  for (const item of entries) {
    if (!item || typeof item.address !== 'string') continue;
    const cleanAddress = clampStr(item.address, BLUEPRINT_LIMITS.addressMax);
    if (!cleanAddress) continue;
    const dedupeKey = cleanAddress.toLowerCase();
    if (seenAddresses.has(dedupeKey)) continue;
    seenAddresses.add(dedupeKey);
    const cleanLabel = clampStr(item.label, BLUEPRINT_LIMITS.addressLabelMax) || 'Casa';
    result.push({
      id: item.id && BLUEPRINT_LIMITS.idPattern.test(item.id) ? item.id : createSafeId('addr'),
      label: cleanLabel,
      address: cleanAddress,
    });
    if (result.length >= BLUEPRINT_LIMITS.savedAddressesMax) break;
  }
  return result;
}

export async function updateCustomerSavedAddresses(params: {
  uid: string;
  savedAddresses: SavedAddressEntry[];
  primaryAddress?: string;
}): Promise<SavedAddressEntry[]> {
  const { uid, savedAddresses, primaryAddress } = params;
  const sanitized = sanitizeSavedAddresses(savedAddresses);
  try {
    const infoRef = doc(db, 'users', uid, 'private', 'info');
    const patch: Record<string, unknown> = {
      savedAddresses: sanitized,
      updatedAt: serverTimestamp(),
    };
    if (typeof primaryAddress === 'string') {
      patch.address = clampStr(primaryAddress, BLUEPRINT_LIMITS.addressMax);
    }
    await updateDoc(infoRef, patch);
    return sanitized;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/private/info`);
  }
}

export async function saveMissingCustomerPhone(
  uid: string,
  rawPhone: string,
  fallbackFullName?: string
): Promise<void> {
  if (!uid || uid === 'balcao_local') return;
  const cleanPhone = clampStr(rawPhone, BLUEPRINT_LIMITS.phoneMax);
  const digits = normalizePhoneDigits(cleanPhone);
  if (digits.length < 10) return;

  try {
    const infoRef = doc(db, 'users', uid, 'private', 'info');
    const infoSnap = await getDoc(infoRef);
    if (infoSnap.exists()) {
      const existing = infoSnap.data() as UserPrivateInfo;
      if (normalizePhoneDigits(existing.phone || '').length >= 10) {
        return;
      }
      await updateDoc(infoRef, {
        phone: cleanPhone,
        updatedAt: serverTimestamp(),
      });
    } else {
      const userSnap = await getDoc(doc(db, 'users', uid));
      const profileName = userSnap.exists()
        ? (userSnap.data() as UserProfile).displayName
        : '';
      const safeFullName =
        clampStr(fallbackFullName || profileName, BLUEPRINT_LIMITS.fullNameMax) ||
        'Cliente Rafinha';
      const resolvedFullName =
        safeFullName.length >= 2 ? safeFullName : 'Cliente Rafinha';
      await setDoc(infoRef, {
        uid,
        fullName: resolvedFullName,
        cpf: '',
        email: clampStr(auth.currentUser?.email || '', BLUEPRINT_LIMITS.emailMax).toLowerCase(),
        phone: cleanPhone,
        updatedAt: serverTimestamp(),
      });
    }

    try {
      const phoneHash = await hashPhone(digits);
      const lookupRef = doc(db, 'phoneLookups', phoneHash);
      const lookupSnap = await getDoc(lookupRef);
      if (!lookupSnap.exists()) {
        const userSnap = await getDoc(doc(db, 'users', uid));
        const displayName = userSnap.exists()
          ? clampStr((userSnap.data() as UserProfile).displayName, BLUEPRINT_LIMITS.displayNameMax)
          : 'Cliente';
        await setDoc(lookupRef, {
          id: phoneHash,
          userId: uid,
          displayName: displayName || 'Cliente',
          createdAt: serverTimestamp(),
        });
      }
    } catch {
      // Best-effort phone lookup sync
    }
  } catch {
    // Non-blocking: order already preserves customerPhone directly
  }
}

function clampDelta(val: number): number {
  const num = Number.isFinite(val) ? Number(val.toFixed(4)) : 0;
  return Math.max(-99999, Math.min(99999, num));
}

function buildStockMovementPayload(params: {
  id?: string;
  inventoryItemId: string;
  inventoryItemName: string;
  unit: MeasureUnit;
  movementType: StockMovementType;
  previousQuantity: number;
  newQuantity: number;
  reason: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  orderId?: string;
  orderNumber?: number;
  purchaseEntryId?: string;
}): Record<string, unknown> {
  const id = params.id || createSafeId('mov');
  const prevQty = clampStockQuantity(params.previousQuantity);
  const nextQty = clampStockQuantity(params.newQuantity);
  const delta = clampDelta(nextQty - prevQty);
  const payload: Record<string, unknown> = {
    id,
    inventoryItemId: clampStr(params.inventoryItemId, BLUEPRINT_LIMITS.idMax),
    inventoryItemName: clampStr(params.inventoryItemName, BLUEPRINT_LIMITS.itemNameMax) || 'Insumo',
    unit: params.unit,
    movementType: params.movementType,
    quantityDelta: delta,
    previousQuantity: prevQty,
    newQuantity: nextQty,
    reason: clampStr(params.reason, 240) || 'Movimentação de estoque',
    actorUid: clampStr(params.actorUid, BLUEPRINT_LIMITS.idMax) || 'admin',
    actorName: clampStr(params.actorName, 120) || 'Sistema',
    actorRole: params.actorRole,
    createdAt: serverTimestamp(),
  };
  if (params.orderId) {
    payload.orderId = clampStr(params.orderId, BLUEPRINT_LIMITS.idMax);
  }
  if (typeof params.orderNumber === 'number' && params.orderNumber >= 1) {
    payload.orderNumber = Math.floor(params.orderNumber);
  }
  if (params.purchaseEntryId) {
    payload.purchaseEntryId = clampStr(params.purchaseEntryId, BLUEPRINT_LIMITS.idMax);
  }
  return payload;
}

export async function fetchUserAccount(uid: string): Promise<{
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
}> {
  const userPath = `users/${uid}`;
  const infoPath = `users/${uid}/private/info`;
  try {
    const profileSnap = await getDoc(doc(db, 'users', uid));
    if (!profileSnap.exists()) {
      return { profile: null, privateInfo: null };
    }
    let privateInfo: UserPrivateInfo | null = null;
    try {
      const infoSnap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
      if (infoSnap.exists()) {
        privateInfo = infoSnap.data() as UserPrivateInfo;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, infoPath);
    }
    return {
      profile: profileSnap.data() as UserProfile,
      privateInfo,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }
}

export async function registerUserAccount(params: {
  uid: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  cpf: string;
  phone: string;
  address?: string;
}): Promise<void> {
  const { uid, email, emailVerified, fullName, cpf, phone, address } = params;
  const isBootstrap = emailVerified && email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
  const userRef = doc(db, 'users', uid);
  const infoRef = doc(db, 'users', uid, 'private', 'info');

  try {
    const existing = await getDoc(userRef);
    const displayName = clampStr(fullName, BLUEPRINT_LIMITS.displayNameMax) || 'Cliente';

    if (!existing.exists()) {
      const role: UserRole = isBootstrap ? 'admin' : 'cliente';
      await setDoc(userRef, {
        uid,
        displayName,
        role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }

    await setDoc(infoRef, {
      uid,
      fullName: clampStr(fullName, BLUEPRINT_LIMITS.fullNameMax),
      cpf: clampStr(cpf, BLUEPRINT_LIMITS.cpfMax),
      email: clampStr(email, BLUEPRINT_LIMITS.emailMax),
      phone: clampStr(phone, BLUEPRINT_LIMITS.phoneMax),
      address: clampStr(address || '', BLUEPRINT_LIMITS.addressMax),
      updatedAt: serverTimestamp(),
    });

    if (isBootstrap) {
      await setDoc(doc(db, 'admins', uid), {
        uid,
        grantedBy: uid,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }
}

export async function hashEmail(email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const data = new TextEncoder().encode(normalized);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function normalizePhoneDigits(phone: string): string {
  let digits = (phone || '').replace(/\D/g, '');
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  return digits;
}

export async function hashPhone(phone: string): Promise<string> {
  const normalized = normalizePhoneDigits(phone);
  const data = new TextEncoder().encode(`phone:${normalized}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function lookupCustomerByEmail(email: string): Promise<UserProfile | null> {
  const emailHash = await hashEmail(email);
  try {
    const lookupSnap = await getDoc(doc(db, 'emailLookups', emailHash));
    if (!lookupSnap.exists()) return null;
    const { userId } = lookupSnap.data() as { userId: string };
    const userSnap = await getDoc(doc(db, 'users', userId));
    return userSnap.exists() ? (userSnap.data() as UserProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `emailLookups/${emailHash}`);
  }
}

export async function lookupCustomerByPhone(phone: string): Promise<UserProfile | null> {
  const normalized = normalizePhoneDigits(phone);
  if (normalized.length < 8) return null;
  const phoneHash = await hashPhone(normalized);
  try {
    const lookupSnap = await getDoc(doc(db, 'phoneLookups', phoneHash));
    if (lookupSnap.exists()) {
      const { userId } = lookupSnap.data() as { userId: string };
      if (userId) {
        const userSnap = await getDoc(doc(db, 'users', userId));
        if (userSnap.exists()) {
          return userSnap.data() as UserProfile;
        }
      }
    }

    // Fallback para contas legadas criadas antes do índice phoneLookups
    try {
      const usersSnap = await getDocs(
        query(collection(db, 'users'), where('role', 'in', ['cliente', 'motoboy', 'balcao', 'admin']))
      );
      for (const uDoc of usersSnap.docs) {
        const profile = uDoc.data() as UserProfile;
        try {
          const infoSnap = await getDoc(doc(db, 'users', profile.uid, 'private', 'info'));
          if (!infoSnap.exists()) continue;
          const infoData = infoSnap.data() as UserPrivateInfo;
          if (normalizePhoneDigits(infoData.phone || '') === normalized) {
            try {
              const displayName =
                clampStr(infoData.fullName || profile.displayName, BLUEPRINT_LIMITS.displayNameMax) ||
                'Cliente';
              await setDoc(doc(db, 'phoneLookups', phoneHash), {
                id: phoneHash,
                userId: profile.uid,
                displayName,
                createdAt: serverTimestamp(),
              });
            } catch {
              // Ignore index backfill failure
            }
            return profile;
          }
        } catch {
          // Ignore unreadable private doc
        }
      }
    } catch {
      // Ignore fallback scan error
    }

    return null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `phoneLookups/${phoneHash}`);
  }
}

export async function registerDirectCustomerAccount(params: {
  fullName: string;
  cpf: string;
  email?: string;
  phone: string;
  address?: string;
}): Promise<string> {
  const { fullName, cpf, email = '', phone, address } = params;
  const cleanEmail = clampStr(email, BLUEPRINT_LIMITS.emailMax).toLowerCase();
  const cleanPhone = clampStr(phone, BLUEPRINT_LIMITS.phoneMax);
  const normalizedPhone = normalizePhoneDigits(cleanPhone);
  if (normalizedPhone.length < 10) {
    throw new Error('Informe um número de celular válido com DDD.');
  }
  if (normalizedPhone === BOOTSTRAP_ADMIN_PHONE_DIGITS) {
    throw new Error(
      `O número ${BOOTSTRAP_ADMIN_PHONE} pertence ao Administrador. Entre pela aba "Possuo Cadastro".`
    );
  }
  const phoneHash = await hashPhone(normalizedPhone);

  try {
    const existingPhoneLookup = await getDoc(doc(db, 'phoneLookups', phoneHash));
    if (existingPhoneLookup.exists()) {
      const { userId } = existingPhoneLookup.data() as { userId: string };
      if (userId) {
        const existingUserSnap = await getDoc(doc(db, 'users', userId));
        if (existingUserSnap.exists()) {
          const existingProfile = existingUserSnap.data() as UserProfile;
          if (existingProfile.role !== 'cliente') {
            throw new Error(
              'Este número de celular já pertence a uma conta da equipe. Entre pela aba "Possuo Cadastro".'
            );
          }
          return userId;
        }
      }
    }

    const custId = createSafeId('cust');
    const displayName = clampStr(fullName, BLUEPRINT_LIMITS.displayNameMax) || 'Cliente';

    const batch = writeBatch(db);
    batch.set(doc(db, 'users', custId), {
      uid: custId,
      displayName,
      role: 'cliente',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const cleanAddress = clampStr(address || '', BLUEPRINT_LIMITS.addressMax);
    const initialSavedAddresses = cleanAddress
      ? [{ id: createSafeId('addr'), label: 'Casa', address: cleanAddress }]
      : [];

    batch.set(doc(db, 'users', custId, 'private', 'info'), {
      uid: custId,
      fullName: clampStr(fullName, BLUEPRINT_LIMITS.fullNameMax),
      cpf: clampStr(cpf, BLUEPRINT_LIMITS.cpfMax),
      email: cleanEmail,
      phone: cleanPhone,
      address: cleanAddress,
      savedAddresses: initialSavedAddresses,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'phoneLookups', phoneHash), {
      id: phoneHash,
      userId: custId,
      displayName,
      createdAt: serverTimestamp(),
    });
    if (cleanEmail) {
      const emailHash = await hashEmail(cleanEmail);
      batch.set(doc(db, 'emailLookups', emailHash), {
        id: emailHash,
        userId: custId,
        displayName,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();

    return custId;
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Possuo Cadastro') ||
        err.message.includes('Administrador'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `users/register_${phoneHash}`);
  }
}

export async function ensureBootstrapAdminAccount(params: {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string | null;
}): Promise<boolean> {
  const { uid, email, emailVerified, displayName } = params;
  if (!emailVerified || email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL) {
    return false;
  }

  const userRef = doc(db, 'users', uid);
  const infoRef = doc(db, 'users', uid, 'private', 'info');
  const adminRef = doc(db, 'admins', uid);

  try {
    const safeName =
      clampStr(displayName || 'Hiam Vitor', BLUEPRINT_LIMITS.fullNameMax) ||
      'Hiam Vitor';
    const validFullName = safeName.length >= 2 ? safeName : 'Hiam Vitor';

    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName: clampStr(validFullName, BLUEPRINT_LIMITS.displayNameMax),
        role: 'admin',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if ((userSnap.data() as UserProfile).role !== 'admin') {
      await updateDoc(userRef, {
        role: 'admin',
        updatedAt: serverTimestamp(),
      });
    }

    const infoSnap = await getDoc(infoRef);
    if (!infoSnap.exists()) {
      await setDoc(infoRef, {
        uid,
        fullName: validFullName,
        cpf: '',
        email: clampStr(email, BLUEPRINT_LIMITS.emailMax),
        phone: '',
        address: '',
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingInfo = infoSnap.data() as Partial<UserPrivateInfo>;
      if (
        existingInfo.cpf === '000.000.000-00' &&
        existingInfo.phone === '(11) 99999-0000' &&
        existingInfo.address === 'Sede Rafinha Lanches'
      ) {
        await updateDoc(infoRef, {
          cpf: '',
          phone: '',
          address: '',
          updatedAt: serverTimestamp(),
        });
      }
    }

    const adminSnap = await getDoc(adminRef);
    if (!adminSnap.exists()) {
      await setDoc(adminRef, {
        uid,
        grantedBy: uid,
        createdAt: serverTimestamp(),
      });
    }

    const bootstrapEmailHash = await hashEmail(BOOTSTRAP_ADMIN_EMAIL);
    const bootstrapLookupRef = doc(db, 'emailLookups', bootstrapEmailHash);
    const bootstrapLookupSnap = await getDoc(bootstrapLookupRef);
    if (!bootstrapLookupSnap.exists()) {
      await setDoc(bootstrapLookupRef, {
        id: bootstrapEmailHash,
        userId: uid,
        displayName: clampStr(validFullName, BLUEPRINT_LIMITS.displayNameMax),
        createdAt: serverTimestamp(),
      });
    } else {
      const lookupData = bootstrapLookupSnap.data() as { userId?: string };
      if (lookupData.userId && lookupData.userId !== uid) {
        const prevUserSnap = await getDoc(doc(db, 'users', lookupData.userId));
        if (!prevUserSnap.exists()) {
          await setDoc(bootstrapLookupRef, {
            id: bootstrapEmailHash,
            userId: uid,
            displayName: clampStr(validFullName, BLUEPRINT_LIMITS.displayNameMax),
            createdAt: serverTimestamp(),
          });
        }
      }
    }

    const latestInfoSnap = await getDoc(infoRef);
    const storedPhone = latestInfoSnap.exists()
      ? (latestInfoSnap.data() as Partial<UserPrivateInfo>).phone || ''
      : '';
    const storedPhoneDigits = normalizePhoneDigits(storedPhone);
    if (storedPhoneDigits.length >= 8) {
      const phoneHash = await hashPhone(storedPhoneDigits);
      const phoneLookupRef = doc(db, 'phoneLookups', phoneHash);
      const phoneLookupSnap = await getDoc(phoneLookupRef);
      if (!phoneLookupSnap.exists()) {
        await setDoc(phoneLookupRef, {
          id: phoneHash,
          userId: uid,
          displayName: clampStr(validFullName, BLUEPRINT_LIMITS.displayNameMax),
          createdAt: serverTimestamp(),
        });
      }
    }

    await ensureDesignatedAdminPhone(uid);

    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }
}

export async function promoteDesignatedPhoneAdminIfNeeded(uid: string): Promise<boolean> {
  if (!uid) return false;
  try {
    const [userSnap, infoSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDoc(doc(db, 'users', uid, 'private', 'info')),
    ]);
    if (!userSnap.exists() || !infoSnap.exists()) return false;
    const profile = userSnap.data() as UserProfile;
    const info = infoSnap.data() as Partial<UserPrivateInfo>;
    if (normalizePhoneDigits(info.phone || '') !== BOOTSTRAP_ADMIN_PHONE_DIGITS) {
      return false;
    }
    if (profile.role !== 'admin') {
      await updateDoc(doc(db, 'users', uid), {
        role: 'admin',
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch {
    return false;
  }
}

export async function ensureDesignatedAdminPhone(activeAdminUid: string): Promise<string | null> {
  try {
    const phoneHash = await hashPhone(BOOTSTRAP_ADMIN_PHONE_DIGITS);
    const phoneLookupRef = doc(db, 'phoneLookups', phoneHash);
    const phoneLookupSnap = await getDoc(phoneLookupRef);

    let ownerUid: string | null = null;
    let ownerProfile: UserProfile | null = null;

    if (phoneLookupSnap.exists()) {
      const lookupUid = (phoneLookupSnap.data() as { userId?: string }).userId;
      if (lookupUid) {
        const uSnap = await getDoc(doc(db, 'users', lookupUid));
        if (uSnap.exists()) {
          ownerUid = lookupUid;
          ownerProfile = uSnap.data() as UserProfile;
        }
      }
    }

    if (!ownerUid) {
      const usersSnap = await getDocs(
        query(collection(db, 'users'), where('role', 'in', ['cliente', 'motoboy', 'balcao', 'admin']))
      );
      for (const uDoc of usersSnap.docs) {
        const profile = uDoc.data() as UserProfile;
        try {
          const iSnap = await getDoc(doc(db, 'users', profile.uid, 'private', 'info'));
          if (!iSnap.exists()) continue;
          const info = iSnap.data() as Partial<UserPrivateInfo>;
          if (normalizePhoneDigits(info.phone || '') === BOOTSTRAP_ADMIN_PHONE_DIGITS) {
            ownerUid = profile.uid;
            ownerProfile = profile;
            break;
          }
        } catch {
          // Ignore private read failure
        }
      }
    }

    if (ownerUid && ownerProfile) {
      if (ownerProfile.role !== 'admin') {
        await updateDoc(doc(db, 'users', ownerUid), {
          role: 'admin',
          updatedAt: serverTimestamp(),
        });
      }
      const adminMarkerRef = doc(db, 'admins', ownerUid);
      const adminMarkerSnap = await getDoc(adminMarkerRef);
      if (!adminMarkerSnap.exists()) {
        try {
          await setDoc(adminMarkerRef, {
            uid: ownerUid,
            grantedBy: activeAdminUid,
            createdAt: serverTimestamp(),
          });
        } catch {
          // Ignore if caller uses manual credentials and marker is granted later via Google
        }
      }
      await removeLinkedStaffMarkers(ownerUid);
      if (!phoneLookupSnap.exists() || (phoneLookupSnap.data() as { userId?: string }).userId !== ownerUid) {
        await setDoc(phoneLookupRef, {
          id: phoneHash,
          userId: ownerUid,
          displayName: clampStr(ownerProfile.displayName, BLUEPRINT_LIMITS.displayNameMax) || 'Administrador',
          createdAt: serverTimestamp(),
        });
      }
      return ownerUid;
    }

    // Nenhum usuário ainda usa (48) 99995-7755: vincular à conta do Administrador principal se estiver sem celular
    let targetBindUid = activeAdminUid;
    const bootstrapUser = await lookupCustomerByEmail(BOOTSTRAP_ADMIN_EMAIL);
    if (bootstrapUser) {
      targetBindUid = bootstrapUser.uid;
    }

    if (targetBindUid) {
      const targetUserSnap = await getDoc(doc(db, 'users', targetBindUid));
      const targetInfoRef = doc(db, 'users', targetBindUid, 'private', 'info');
      const targetInfoSnap = await getDoc(targetInfoRef);
      if (targetUserSnap.exists() && targetInfoSnap.exists()) {
        const targetProfile = targetUserSnap.data() as UserProfile;
        const targetInfo = targetInfoSnap.data() as Partial<UserPrivateInfo>;
        const existingPhoneDigits = normalizePhoneDigits(targetInfo.phone || '');
        if (existingPhoneDigits.length < 8) {
          await updateDoc(targetInfoRef, {
            phone: BOOTSTRAP_ADMIN_PHONE,
            updatedAt: serverTimestamp(),
          });
          await setDoc(phoneLookupRef, {
            id: phoneHash,
            userId: targetBindUid,
            displayName:
              clampStr(targetInfo.fullName || targetProfile.displayName, BLUEPRINT_LIMITS.displayNameMax) ||
              'Administrador',
            createdAt: serverTimestamp(),
          });
          return targetBindUid;
        }
      }
    }

    // Fallback: criar registro administrativo dedicado para (48) 99995-7755 caso a conta principal já use outro celular
    const dedicatedId = `adm_${BOOTSTRAP_ADMIN_PHONE_DIGITS}`;
    const dedicatedUserRef = doc(db, 'users', dedicatedId);
    const dedicatedUserSnap = await getDoc(dedicatedUserRef);
    const displayName = `Administrador ${BOOTSTRAP_ADMIN_PHONE}`;
    if (!dedicatedUserSnap.exists()) {
      try {
        await setDoc(dedicatedUserRef, {
          uid: dedicatedId,
          displayName,
          role: 'admin',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        await setDoc(dedicatedUserRef, {
          uid: dedicatedId,
          displayName,
          role: 'cliente',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await updateDoc(dedicatedUserRef, {
          role: 'admin',
          updatedAt: serverTimestamp(),
        });
      }
      await setDoc(doc(db, 'users', dedicatedId, 'private', 'info'), {
        uid: dedicatedId,
        fullName: 'Administrador Principal',
        cpf: '',
        email: '',
        phone: BOOTSTRAP_ADMIN_PHONE,
        address: '',
        updatedAt: serverTimestamp(),
      });
      try {
        await setDoc(doc(db, 'admins', dedicatedId), {
          uid: dedicatedId,
          grantedBy: activeAdminUid,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Ignore if manual auth without marker permission
      }
      await setDoc(phoneLookupRef, {
        id: phoneHash,
        userId: dedicatedId,
        displayName: 'Administrador Principal',
        createdAt: serverTimestamp(),
      });
    }
    return dedicatedId;
  } catch {
    return null;
  }
}

export async function ensureBalcaoAtendimentoAccount(): Promise<string | null> {
  try {
    const usersSnap = await getDocs(
      query(collection(db, 'users'), where('role', '==', 'balcao'))
    );
    const hasAnyBalcaoAccount = !usersSnap.empty;
    if (hasAnyBalcaoAccount) {
      return null;
    }

    const balcaoUid = 'balcao_atendimentos';
    const userRef = doc(db, 'users', balcaoUid);
    const existingSnap = await getDoc(userRef);
    if (existingSnap.exists()) {
      return balcaoUid;
    }

    const displayName = 'Balcão de Atendimentos';
    try {
      await setDoc(userRef, {
        uid: balcaoUid,
        displayName,
        role: 'balcao',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      await setDoc(userRef, {
        uid: balcaoUid,
        displayName,
        role: 'cliente',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(userRef, {
        role: 'balcao',
        updatedAt: serverTimestamp(),
      });
    }

    const infoRef = doc(db, 'users', balcaoUid, 'private', 'info');
    const infoSnap = await getDoc(infoRef);
    if (!infoSnap.exists()) {
      await setDoc(infoRef, {
        uid: balcaoUid,
        fullName: displayName,
        cpf: '',
        email: '',
        phone: '',
        address: '',
        updatedAt: serverTimestamp(),
      });
    }

    return balcaoUid;
  } catch {
    return null;
  }
}

export async function ensurePromotedAdminSession(params: {
  authUid: string;
  targetUid: string;
  email: string;
}): Promise<boolean> {
  const { authUid, targetUid, email } = params;
  const cleanEmail = email.trim().toLowerCase();
  if (
    !cleanEmail ||
    (LEGACY_REMOVED_ADMIN_EMAILS as readonly string[]).includes(cleanEmail)
  ) {
    return false;
  }

  const adminRef = doc(db, 'admins', authUid);
  try {
    const adminSnap = await getDoc(adminRef);
    if (!adminSnap.exists()) {
      await setDoc(adminRef, {
        uid: authUid,
        grantedBy: targetUid,
        createdAt: serverTimestamp(),
      });
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `admins/${authUid}`);
  }
}

async function removeLinkedAdminMarkers(
  targetUid: string,
  excludeAuthUid?: string
): Promise<void> {
  try {
    const linkedSnap = await getDocs(
      query(collection(db, 'admins'), where('grantedBy', '==', targetUid))
    );
    const refsToDelete = linkedSnap.docs
      .filter((d) => d.id !== excludeAuthUid)
      .map((d) => d.ref);
    if (refsToDelete.length > 0) {
      await deleteDocRefsInChunks(refsToDelete);
    }
  } catch {
    // Ignore if none exist
  }
}

export async function ensureVerifiedStaffSession(params: {
  authUid: string;
  targetUid: string;
  email: string;
  role: 'motoboy' | 'balcao';
}): Promise<boolean> {
  const { authUid, targetUid, email, role } = params;
  const cleanEmail = email.trim().toLowerCase();
  if (
    !cleanEmail ||
    (LEGACY_REMOVED_ADMIN_EMAILS as readonly string[]).includes(cleanEmail)
  ) {
    return false;
  }

  const staffRef = doc(db, 'staffLinks', authUid);
  try {
    const staffSnap = await getDoc(staffRef);
    const existingData = staffSnap.exists()
      ? (staffSnap.data() as { grantedBy?: string; role?: string })
      : null;
    if (
      !existingData ||
      existingData.grantedBy !== targetUid ||
      existingData.role !== role
    ) {
      await setDoc(staffRef, {
        uid: authUid,
        grantedBy: targetUid,
        role,
        createdAt: serverTimestamp(),
      });
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `staffLinks/${authUid}`);
  }
}

async function removeLinkedStaffMarkers(
  targetUid: string,
  excludeAuthUid?: string
): Promise<void> {
  try {
    const linkedSnap = await getDocs(
      query(collection(db, 'staffLinks'), where('grantedBy', '==', targetUid))
    );
    const refsToDelete = linkedSnap.docs
      .filter((d) => d.id !== excludeAuthUid)
      .map((d) => d.ref);
    if (refsToDelete.length > 0) {
      await deleteDocRefsInChunks(refsToDelete);
    }
  } catch {
    // Ignore if none exist
  }
}

export async function removeTestAccountsIfPresent(): Promise<number> {
  const testUids = [
    'test_cliente_rafinha',
    'test_motoboy_rafinha',
    'test_balcao_rafinha',
  ];
  try {
    const refsToDelete: DocumentReference[] = [];
    for (const uid of testUids) {
      const userRef = doc(db, 'users', uid);
      const infoRef = doc(db, 'users', uid, 'private', 'info');
      const [uSnap, iSnap] = await Promise.all([getDoc(userRef), getDoc(infoRef)]);
      if (iSnap.exists()) refsToDelete.push(infoRef);
      if (uSnap.exists()) refsToDelete.push(userRef);
    }
    if (refsToDelete.length > 0) {
      await deleteDocRefsInChunks(refsToDelete);
    }
    return refsToDelete.length;
  } catch {
    return 0;
  }
}

export async function seedInitialDatabaseIfEmpty(): Promise<void> {
  try {
    const invSnap = await getDocs(
      query(collection(db, 'inventory'), where('quantity', '>=', 0))
    );
    const menuSnap = await getDocs(
      query(collection(db, 'menuItems'), where('price', '>=', 0))
    );
    const settingsSnap = await getDoc(doc(db, 'settings', 'finance'));

    const batch = writeBatch(db);
    let hasWrites = false;

    if (invSnap.empty) {
      for (const item of INITIAL_INVENTORY) {
        batch.set(doc(db, 'inventory', item.id), {
          ...item,
          updatedAt: serverTimestamp(),
        });
      }
      hasWrites = true;
    }

    if (menuSnap.empty) {
      for (const item of INITIAL_MENU_ITEMS) {
        batch.set(doc(db, 'menuItems', item.id), {
          ...item,
          updatedAt: serverTimestamp(),
        });
      }
      hasWrites = true;
    }

    if (!settingsSnap.exists()) {
      batch.set(doc(db, 'settings', 'finance'), {
        ...INITIAL_FINANCE_SETTINGS,
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }

    if (hasWrites) {
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'seed_initial_catalog');
  }
}

export async function syncOfficialMenuCatalog(options?: {
  forceOverwriteAll?: boolean;
}): Promise<{
  addedInventory: number;
  addedMenu: number;
  removedLegacy: number;
}> {
  try {
    const forceOverwriteAll = Boolean(options?.forceOverwriteAll);
    const [invSnap, menuSnap] = await Promise.all([
      getDocs(query(collection(db, 'inventory'), where('quantity', '>=', 0))),
      getDocs(query(collection(db, 'menuItems'), where('price', '>=', 0))),
    ]);

    const existingInvIds = new Set(invSnap.docs.map((d) => d.id));
    const existingMenuIds = new Set(menuSnap.docs.map((d) => d.id));
    const legacySet = new Set<string>(LEGACY_V1_MENU_IDS);

    const missingInv = INITIAL_INVENTORY.filter((item) => !existingInvIds.has(item.id));
    const legacyMenuIdsToRemove = menuSnap.docs
      .map((d) => d.id)
      .filter((id) => legacySet.has(id));

    const menuItemsToWrite = forceOverwriteAll
      ? INITIAL_MENU_ITEMS
      : INITIAL_MENU_ITEMS.filter((item) => !existingMenuIds.has(item.id));

    if (
      missingInv.length === 0 &&
      legacyMenuIdsToRemove.length === 0 &&
      menuItemsToWrite.length === 0
    ) {
      return { addedInventory: 0, addedMenu: 0, removedLegacy: 0 };
    }

    type BatchOp = () => void;
    let batch = writeBatch(db);
    let opCount = 0;

    const commitIfFull = async () => {
      if (opCount >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        opCount = 0;
      }
    };

    const enqueue = async (fn: BatchOp) => {
      fn();
      opCount += 1;
      await commitIfFull();
    };

    for (const item of missingInv) {
      await enqueue(() => {
        batch.set(doc(db, 'inventory', item.id), {
          ...item,
          updatedAt: serverTimestamp(),
        });
      });
    }

    for (const oldId of legacyMenuIdsToRemove) {
      await enqueue(() => {
        batch.delete(doc(db, 'menuItems', oldId));
      });
    }

    for (const item of menuItemsToWrite) {
      await enqueue(() => {
        batch.set(doc(db, 'menuItems', item.id), {
          ...item,
          updatedAt: serverTimestamp(),
        });
      });
    }

    if (opCount > 0) {
      await batch.commit();
    }

    return {
      addedInventory: missingInv.length,
      addedMenu: menuItemsToWrite.length,
      removedLegacy: legacyMenuIdsToRemove.length,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'sync_official_menu_catalog');
  }
}

export async function syncExpandedCatalogIfMissing(): Promise<{
  addedInventory: number;
  addedMenu: number;
}> {
  try {
    const [invSnap, menuSnap] = await Promise.all([
      getDocs(query(collection(db, 'inventory'), where('quantity', '>=', 0))),
      getDocs(query(collection(db, 'menuItems'), where('price', '>=', 0))),
    ]);

    const existingInvIds = new Set(invSnap.docs.map((d) => d.id));
    const existingMenuIds = new Set(menuSnap.docs.map((d) => d.id));
    const legacySet = new Set<string>(LEGACY_V1_MENU_IDS);
    const hasLegacyV1 = menuSnap.docs.some((d) => legacySet.has(d.id));
    const hasOfficialV2 = existingMenuIds.has('raf_01_x_salada');

    // One-time automatic migration from v1 sample menu to official v2 menu
    if (hasLegacyV1 && !hasOfficialV2) {
      const migrated = await syncOfficialMenuCatalog({ forceOverwriteAll: true });
      return {
        addedInventory: migrated.addedInventory,
        addedMenu: migrated.addedMenu,
      };
    }

    const missingInv = INITIAL_INVENTORY.filter((item) => !existingInvIds.has(item.id));
    // Only auto-add missing v2 items if catalog isn't already populated with custom items
    const missingMenu = hasOfficialV2
      ? []
      : INITIAL_MENU_ITEMS.filter((item) => !existingMenuIds.has(item.id));

    if (missingInv.length === 0 && missingMenu.length === 0) {
      return { addedInventory: 0, addedMenu: 0 };
    }

    const batch = writeBatch(db);
    for (const item of missingInv) {
      batch.set(doc(db, 'inventory', item.id), {
        ...item,
        updatedAt: serverTimestamp(),
      });
    }
    for (const item of missingMenu) {
      batch.set(doc(db, 'menuItems', item.id), {
        ...item,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return { addedInventory: missingInv.length, addedMenu: missingMenu.length };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'sync_expanded_catalog');
  }
}

export async function createNotification(params: {
  targetRole: 'all' | UserRole;
  targetUserId?: string;
  title: string;
  body: string;
  type: NotificationType;
}): Promise<void> {
  const id = createSafeId('notif');
  try {
    const payload: Record<string, unknown> = {
      id,
      targetRole: params.targetRole,
      title: clampStr(params.title, BLUEPRINT_LIMITS.notifTitleMax),
      body: clampStr(params.body, BLUEPRINT_LIMITS.notifBodyMax),
      type: params.type,
      readBy: [],
      createdAt: serverTimestamp(),
    };
    if (params.targetUserId) {
      payload.targetUserId = clampStr(params.targetUserId, BLUEPRINT_LIMITS.idMax);
    }
    await setDoc(doc(db, 'notifications', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `notifications/${id}`);
  }
}

export async function markNotificationRead(notif: { id: string; readBy?: string[] }, uid: string): Promise<void> {
  const current = notif.readBy || [];
  if (current.includes(uid)) return;
  try {
    await updateDoc(doc(db, 'notifications', notif.id), {
      readBy: [...current.slice(-48), uid],
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notif.id}`);
  }
}

export async function placeCustomerOrder(orderData: Omit<Order, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
  const id = createSafeId('ord');
  const fulfillmentType: FulfillmentType = orderData.fulfillmentType || 'entrega';
  const cleanCustomerName =
    clampStr(orderData.customerName, BLUEPRINT_LIMITS.fullNameMax) || 'Cliente';
  const safeItems = orderData.items.slice(0, BLUEPRINT_LIMITS.orderItemsMax);

  const deductions: Record<string, { unit: MeasureUnit; amount: number }[]> = {};
  const addDeduction = (invId: string, unit: MeasureUnit, amount: number) => {
    if (!invId) return;
    if (!deductions[invId]) deductions[invId] = [];
    deductions[invId].push({ unit, amount });
  };

  for (const item of safeItems) {
    for (const ing of item.recipeSnapshot) {
      if (item.removedIngredients.includes(ing.name)) continue;
      addDeduction(ing.inventoryItemId, ing.unit, ing.amount * item.quantity);
    }
    for (const ext of item.addedExtras) {
      addDeduction(ext.inventoryItemId, ext.unit, ext.amount * item.quantity);
    }
  }
  const invIds = Object.keys(deductions);

  try {
    await runTransaction(db, async (tx) => {
      const invReads = await Promise.all(
        invIds.map(async (invId) => ({
          invId,
          ref: doc(db, 'inventory', invId),
          snap: await tx.get(doc(db, 'inventory', invId)),
        }))
      );

      const existingInvReads = invReads.filter((entry) => entry.snap.exists());
      const didDeductAnyStock = existingInvReads.length > 0;
      let calcCost = 0;
      const invMap: Record<string, InventoryItem> = {};

      if (didDeductAnyStock) {
        for (const entry of existingInvReads) {
          const inv = entry.snap.data() as InventoryItem;
          invMap[inv.id] = inv;
          const totalToDeduct = deductions[entry.invId].reduce(
            (sum, d) => sum + getInventoryDeductionAmount(d.amount, d.unit, inv.unit),
            0
          );
          const prevQty = clampStockQuantity(inv.quantity);
          const nextQty = clampStockQuantity(prevQty - totalToDeduct);
          if (Math.abs(nextQty - prevQty) >= 0.0001) {
            tx.update(entry.ref, {
              quantity: nextQty,
              updatedAt: serverTimestamp(),
            });
            const mvPayload = buildStockMovementPayload({
              inventoryItemId: inv.id,
              inventoryItemName: inv.name,
              unit: inv.unit,
              movementType: 'baixa_pedido',
              previousQuantity: prevQty,
              newQuantity: nextQty,
              reason: `Baixa automática · Pedido #${orderData.orderNumber}`,
              actorUid: orderData.customerId,
              actorName: cleanCustomerName,
              actorRole: 'cliente',
              orderId: id,
              orderNumber: orderData.orderNumber,
            });
            tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
          }
        }

        for (const item of safeItems) {
          for (const ing of item.recipeSnapshot) {
            if (item.removedIngredients.includes(ing.name)) continue;
            const inv = invMap[ing.inventoryItemId];
            if (inv) calcCost += getRecipeIngredientCost(ing.amount, ing.unit, inv) * item.quantity;
          }
          for (const ext of item.addedExtras) {
            const inv = invMap[ext.inventoryItemId];
            if (inv) calcCost += getRecipeIngredientCost(ext.amount, ext.unit, inv) * item.quantity;
          }
        }
      }

      const payload: Record<string, unknown> = {
        ...orderData,
        id,
        fulfillmentType,
        paymentPending: false,
        customerName: cleanCustomerName,
        customerPhone: clampStr(orderData.customerPhone, BLUEPRINT_LIMITS.phoneMax),
        deliveryAddress: clampStr(orderData.deliveryAddress, BLUEPRINT_LIMITS.addressMax),
        items: safeItems,
        estimatedProductionCost:
          calcCost > 0
            ? Number(calcCost.toFixed(2))
            : Number((orderData.estimatedProductionCost || 0).toFixed(2)),
        status: 'pendente',
        sodaConfirmedByMotoboy: false,
        stockDeducted: invIds.length === 0 ? true : didDeductAnyStock,
        sodaStockDeducted: didDeductAnyStock && Boolean(orderData.hasSoda),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (orderData.pixCode !== undefined) {
        payload.pixCode = clampStr(orderData.pixCode, 512);
      } else {
        delete payload.pixCode;
      }

      if (orderData.pixPaid !== undefined) {
        payload.pixPaid = orderData.pixPaid;
      } else if (orderData.paymentMethod === 'pix') {
        payload.pixPaid = false;
      } else {
        delete payload.pixPaid;
      }

      const cleanOrderNotes = clampStr(orderData.notes, BLUEPRINT_LIMITS.orderNotesMax);
      if (cleanOrderNotes) {
        payload.notes = cleanOrderNotes;
      } else {
        delete payload.notes;
      }

      tx.set(doc(db, 'orders', id), payload);
    });

    if (fulfillmentType === 'balcao') {
      await createNotification({
        targetRole: 'balcao',
        title: `Novo Pedido Retirar no Balcão #${orderData.orderNumber}`,
        body: `${orderData.customerName} solicitou retirada no balcão — R$ ${orderData.total.toFixed(2).replace('.', ',')}.`,
        type: 'order',
      });
    }

    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `orders/${id}`);
  }
}

export async function placeBalcaoOrder(params: {
  orderNumber: number;
  attendantId: string;
  attendantName: string;
  attendantRole?: UserRole;
  tableNumber: string;
  customerLabel: string;
  items: Order['items'];
  subtotal: number;
  estimatedProductionCost: number;
  notes?: string;
}): Promise<string> {
  const id = createSafeId('ord');
  const cleanTable = clampStr(params.tableNumber, 20);
  const cleanAttendantName =
    clampStr(params.attendantName, BLUEPRINT_LIMITS.fullNameMax) || 'Atendente Balcão';
  const actorRole: UserRole = params.attendantRole || 'balcao';
  const cleanCustomerName =
    clampStr(params.customerLabel || `Mesa ${cleanTable}`, BLUEPRINT_LIMITS.fullNameMax) ||
    `Mesa ${cleanTable}`;

  const deductions: Record<string, { unit: MeasureUnit; amount: number }[]> = {};
  const addDeduction = (invId: string, unit: MeasureUnit, amount: number) => {
    if (!deductions[invId]) deductions[invId] = [];
    deductions[invId].push({ unit, amount });
  };

  for (const item of params.items) {
    for (const ing of item.recipeSnapshot) {
      if (item.removedIngredients.includes(ing.name)) continue;
      addDeduction(ing.inventoryItemId, ing.unit, ing.amount * item.quantity);
    }
    for (const ext of item.addedExtras) {
      addDeduction(ext.inventoryItemId, ext.unit, ext.amount * item.quantity);
    }
  }

  const invIds = Object.keys(deductions);
  const lowStockWarnings: string[] = [];

  try {
    await runTransaction(db, async (tx) => {
      const invReads = await Promise.all(
        invIds.map(async (invId) => ({
          invId,
          ref: doc(db, 'inventory', invId),
          snap: await tx.get(doc(db, 'inventory', invId)),
        }))
      );

      let calcCost = 0;
      const invMap: Record<string, InventoryItem> = {};

      for (const entry of invReads) {
        let inv: InventoryItem | null = entry.snap.exists()
          ? (entry.snap.data() as InventoryItem)
          : null;
        let seededMissing = false;

        if (!inv && actorRole === 'admin') {
          const seedItem = INITIAL_INVENTORY.find((i) => i.id === entry.invId);
          if (seedItem) {
            inv = { ...seedItem, updatedAt: null };
            seededMissing = true;
          }
        }
        if (!inv) continue;

        invMap[inv.id] = inv;
        const totalToDeduct = deductions[entry.invId].reduce(
          (sum, d) => sum + getInventoryDeductionAmount(d.amount, d.unit, inv.unit),
          0
        );
        const prevQty = clampStockQuantity(inv.quantity);
        const nextQty = clampStockQuantity(prevQty - totalToDeduct);
        if (seededMissing) {
          tx.set(entry.ref, {
            id: inv.id,
            name: clampStr(inv.name, BLUEPRINT_LIMITS.itemNameMax),
            category: inv.category,
            unit: inv.unit,
            quantity: nextQty,
            minQuantity: clampStockQuantity(inv.minQuantity),
            costPerUnit: Number(inv.costPerUnit) || 0,
            isSoda: Boolean(inv.isSoda),
            updatedAt: serverTimestamp(),
          });
        } else if (Math.abs(nextQty - prevQty) >= 0.0001) {
          tx.update(entry.ref, {
            quantity: nextQty,
            updatedAt: serverTimestamp(),
          });
        }
        if (Math.abs(nextQty - prevQty) >= 0.0001) {
          const mvPayload = buildStockMovementPayload({
            inventoryItemId: inv.id,
            inventoryItemName: inv.name,
            unit: inv.unit,
            movementType: 'baixa_pedido',
            previousQuantity: prevQty,
            newQuantity: nextQty,
            reason: `Pedido Balcão #${params.orderNumber} (Mesa ${cleanTable || 'Balcão'})`,
            actorUid: params.attendantId,
            actorName: cleanAttendantName,
            actorRole,
            orderId: id,
            orderNumber: params.orderNumber,
          });
          tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
        }
        if (nextQty <= inv.minQuantity) {
          lowStockWarnings.push(`${inv.name} (${nextQty}${inv.unit})`);
        }
      }

      for (const item of params.items) {
        for (const ing of item.recipeSnapshot) {
          if (item.removedIngredients.includes(ing.name)) continue;
          const inv = invMap[ing.inventoryItemId];
          if (inv) calcCost += getRecipeIngredientCost(ing.amount, ing.unit, inv) * item.quantity;
        }
        for (const ext of item.addedExtras) {
          const inv = invMap[ext.inventoryItemId];
          if (inv) calcCost += getRecipeIngredientCost(ext.amount, ext.unit, inv) * item.quantity;
        }
      }

      const hasSoda = params.items.some((i) => i.isSoda);
      const totalRounded = Number(params.subtotal.toFixed(2));
      const cleanOrderNotes = clampStr(params.notes, BLUEPRINT_LIMITS.orderNotesMax);

      const balcaoPayload: Record<string, unknown> = {
        id,
        orderNumber: params.orderNumber,
        customerId: clampStr(params.attendantId, BLUEPRINT_LIMITS.idMax),
        customerName: cleanCustomerName,
        customerPhone: `Mesa ${cleanTable}`,
        deliveryAddress: `Mesa ${cleanTable} · Consumo no Balcão`,
        fulfillmentType: 'balcao',
        tableNumber: cleanTable,
        paymentPending: true,
        attendantId: clampStr(params.attendantId, BLUEPRINT_LIMITS.idMax),
        attendantName: cleanAttendantName,
        items: params.items.slice(0, BLUEPRINT_LIMITS.orderItemsMax),
        subtotal: totalRounded,
        deliveryFee: 0,
        total: totalRounded,
        estimatedProductionCost:
          calcCost > 0
            ? Number(calcCost.toFixed(2))
            : Number(params.estimatedProductionCost.toFixed(2)),
        paymentMethod: 'a_combinar',
        needsChange: false,
        changeFor: 0,
        changeAmount: 0,
        hasSoda,
        sodaConfirmedByMotoboy: false,
        stockDeducted: true,
        sodaStockDeducted: false,
        status: 'preparo',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanOrderNotes) {
        balcaoPayload.notes = cleanOrderNotes;
      }

      tx.set(doc(db, 'orders', id), balcaoPayload);
    });

    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `orders/${id}`);
  }
}

export async function updateBalcaoOrderItems(params: {
  order: Order;
  tableNumber: string;
  customerLabel: string;
  items: Order['items'];
  subtotal: number;
  estimatedProductionCost: number;
  attendantId: string;
  attendantName: string;
  attendantRole?: UserRole;
  notes?: string;
}): Promise<void> {
  const cleanTable = clampStr(params.tableNumber, 20) || '01';
  const cleanCustomerName =
    clampStr(params.customerLabel || `Mesa ${cleanTable}`, BLUEPRINT_LIMITS.fullNameMax) ||
    `Mesa ${cleanTable}`;
  const cleanAttendantName =
    clampStr(params.attendantName, BLUEPRINT_LIMITS.fullNameMax) || 'Atendente Balcão';
  const actorRole: UserRole = params.attendantRole || 'balcao';
  const safeItems = params.items.slice(0, BLUEPRINT_LIMITS.orderItemsMax);
  const orderRef = doc(db, 'orders', params.order.id);

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error('Pedido não encontrado.');
      const liveOrder = orderSnap.data() as Order;

      const deltaEntries: Record<string, { unit: MeasureUnit; delta: number }[]> = {};
      const pushDelta = (invId: string, unit: MeasureUnit, delta: number) => {
        if (!deltaEntries[invId]) deltaEntries[invId] = [];
        deltaEntries[invId].push({ unit, delta });
      };

      if (liveOrder.stockDeducted) {
        for (const item of liveOrder.items) {
          for (const ing of item.recipeSnapshot) {
            if (item.removedIngredients.includes(ing.name)) continue;
            pushDelta(ing.inventoryItemId, ing.unit, -(ing.amount * item.quantity));
          }
          for (const ext of item.addedExtras) {
            pushDelta(ext.inventoryItemId, ext.unit, -(ext.amount * item.quantity));
          }
        }
        for (const item of safeItems) {
          for (const ing of item.recipeSnapshot) {
            if (item.removedIngredients.includes(ing.name)) continue;
            pushDelta(ing.inventoryItemId, ing.unit, ing.amount * item.quantity);
          }
          for (const ext of item.addedExtras) {
            pushDelta(ext.inventoryItemId, ext.unit, ext.amount * item.quantity);
          }
        }
      }

      // Collect all inventory IDs needed for cost recalculation & stock adjustment
      const allInvIds = new Set<string>(Object.keys(deltaEntries));
      for (const item of safeItems) {
        for (const ing of item.recipeSnapshot) allInvIds.add(ing.inventoryItemId);
        for (const ext of item.addedExtras) allInvIds.add(ext.inventoryItemId);
      }

      const invReads = await Promise.all(
        Array.from(allInvIds).map(async (invId) => ({
          invId,
          ref: doc(db, 'inventory', invId),
          snap: await tx.get(doc(db, 'inventory', invId)),
        }))
      );

      const invMap: Record<string, InventoryItem> = {};
      for (const entry of invReads) {
        if (!entry.snap.exists()) continue;
        const inv = entry.snap.data() as InventoryItem;
        invMap[inv.id] = inv;

        const changes = deltaEntries[entry.invId];
        if (changes && changes.length > 0 && liveOrder.stockDeducted) {
          const netDeduction = changes.reduce(
            (sum, d) => sum + getInventoryDeductionAmount(Math.abs(d.delta), d.unit, inv.unit) * Math.sign(d.delta),
            0
          );
          if (Math.abs(netDeduction) > 0.0001) {
            const prevQty = clampStockQuantity(inv.quantity);
            const nextQty = clampStockQuantity(prevQty - netDeduction);
            if (Math.abs(nextQty - prevQty) >= 0.0001) {
              tx.update(entry.ref, {
                quantity: nextQty,
                updatedAt: serverTimestamp(),
              });
              const mvPayload = buildStockMovementPayload({
                inventoryItemId: inv.id,
                inventoryItemName: inv.name,
                unit: inv.unit,
                movementType: 'baixa_pedido',
                previousQuantity: prevQty,
                newQuantity: nextQty,
                reason: `Ajuste no pedido #${liveOrder.orderNumber} (Mesa ${cleanTable})`,
                actorUid: params.attendantId,
                actorName: cleanAttendantName,
                actorRole,
                orderId: liveOrder.id,
                orderNumber: liveOrder.orderNumber,
              });
              tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
            }
          }
        }
      }

      let calcCost = 0;
      for (const item of safeItems) {
        for (const ing of item.recipeSnapshot) {
          if (item.removedIngredients.includes(ing.name)) continue;
          const inv = invMap[ing.inventoryItemId];
          if (inv) calcCost += getRecipeIngredientCost(ing.amount, ing.unit, inv) * item.quantity;
        }
        for (const ext of item.addedExtras) {
          const inv = invMap[ext.inventoryItemId];
          if (inv) calcCost += getRecipeIngredientCost(ext.amount, ext.unit, inv) * item.quantity;
        }
      }

      const totalRounded = Number(params.subtotal.toFixed(2));
      const hasSoda = safeItems.some((i) => i.isSoda);
      const editUpdates: Record<string, unknown> = {
        tableNumber: cleanTable,
        customerName: cleanCustomerName,
        customerPhone: `Mesa ${cleanTable}`,
        deliveryAddress: `Mesa ${cleanTable} · Consumo no Balcão`,
        items: safeItems,
        subtotal: totalRounded,
        total: Number((totalRounded + (liveOrder.deliveryFee || 0)).toFixed(2)),
        estimatedProductionCost:
          calcCost > 0
            ? Number(calcCost.toFixed(2))
            : Number(params.estimatedProductionCost.toFixed(2)),
        hasSoda,
        attendantId: clampStr(params.attendantId, BLUEPRINT_LIMITS.idMax),
        attendantName: cleanAttendantName,
        updatedAt: serverTimestamp(),
      };
      if (params.notes !== undefined) {
        editUpdates.notes = clampStr(params.notes, BLUEPRINT_LIMITS.orderNotesMax);
      }

      tx.update(orderRef, editUpdates);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orders/${params.order.id}`);
  }
}

export async function updateBalcaoOrderStatus(params: {
  order: Order;
  nextStatus: OrderStatus;
  attendantId: string;
  attendantName: string;
}): Promise<void> {
  const { order, nextStatus, attendantId, attendantName } = params;
  try {
    await updateDoc(doc(db, 'orders', order.id), {
      status: nextStatus,
      attendantId: clampStr(attendantId, BLUEPRINT_LIMITS.idMax),
      attendantName: clampStr(attendantName, BLUEPRINT_LIMITS.fullNameMax) || 'Atendente Balcão',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
  }
}

export async function finalizeBalcaoOrderPayment(params: {
  order: Order;
  paymentMethod: Exclude<PaymentMethod, 'a_combinar'>;
  attendantId: string;
  attendantName: string;
  needsChange?: boolean;
  changeFor?: number;
  changeAmount?: number;
  pixCode?: string;
}): Promise<void> {
  const {
    order,
    paymentMethod,
    attendantId,
    attendantName,
    needsChange = false,
    changeFor = 0,
    changeAmount = 0,
    pixCode,
  } = params;

  try {
    const payload: Record<string, unknown> = {
      status: 'entregue',
      paymentMethod,
      paymentPending: false,
      needsChange: paymentMethod === 'dinheiro' ? needsChange : false,
      changeFor: paymentMethod === 'dinheiro' && needsChange ? Number(changeFor.toFixed(2)) : 0,
      changeAmount: paymentMethod === 'dinheiro' && needsChange ? Number(changeAmount.toFixed(2)) : 0,
      attendantId: clampStr(attendantId, BLUEPRINT_LIMITS.idMax),
      attendantName: clampStr(attendantName, BLUEPRINT_LIMITS.fullNameMax) || 'Atendente Balcão',
      deliveredAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (paymentMethod === 'pix') {
      payload.pixPaid = true;
      if (pixCode) payload.pixCode = clampStr(pixCode, 512);
    }

    await updateDoc(doc(db, 'orders', order.id), payload);

    await createNotification({
      targetRole: 'cliente',
      targetUserId: order.customerId,
      title: `Pagamento Confirmado — Pedido #${order.orderNumber}`,
      body: `Mesa ${order.tableNumber || 'Balcão'} encerrada no ${paymentMethod.toUpperCase()} — R$ ${order.total.toFixed(2).replace('.', ',')}.`,
      type: 'order',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
  }
}

export async function confirmOrderAndDeductStock(
  order: Order,
  options?: {
    pixPaid?: boolean;
    actor?: { uid: string; name: string; role: UserRole };
  }
): Promise<void> {
  const orderRef = doc(db, 'orders', order.id);
  const actorUid = options?.actor?.uid || 'admin_cozinha';
  const actorName = options?.actor?.name || 'Administração / Cozinha';
  const actorRole: UserRole = options?.actor?.role || 'admin';

  // Aggregate all ingredient and beverage deductions from the Menu recipe (converting g -> kg automatically)
  const deductions: Record<string, { unit: MeasureUnit; amount: number }[]> = {};
  const addDeduction = (invId: string, unit: MeasureUnit, amount: number) => {
    if (!deductions[invId]) deductions[invId] = [];
    deductions[invId].push({ unit, amount });
  };

  for (const item of order.items) {
    for (const ing of item.recipeSnapshot) {
      if (item.removedIngredients.includes(ing.name)) continue;
      addDeduction(ing.inventoryItemId, ing.unit, ing.amount * item.quantity);
    }
    for (const ext of item.addedExtras) {
      addDeduction(ext.inventoryItemId, ext.unit, ext.amount * item.quantity);
    }
  }

  const allInvIds = new Set<string>(Object.keys(deductions));
  for (const item of order.items) {
    for (const ing of item.recipeSnapshot) allInvIds.add(ing.inventoryItemId);
    for (const ext of item.addedExtras) allInvIds.add(ext.inventoryItemId);
  }
  const invIds = Array.from(allInvIds);
  const lowStockWarnings: string[] = [];

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error('Pedido não encontrado.');
      const liveOrder = orderSnap.data() as Order;

      // Read all needed inventory items first
      const invReads = await Promise.all(
        invIds.map(async (id) => ({
          id,
          ref: doc(db, 'inventory', id),
          snap: await tx.get(doc(db, 'inventory', id)),
        }))
      );

      let updatedProductionCost = 0;
      const invMap: Record<string, InventoryItem> = {};

      for (const entry of invReads) {
        let inv: InventoryItem | null = entry.snap.exists()
          ? (entry.snap.data() as InventoryItem)
          : null;
        let seededMissing = false;

        if (!inv && actorRole === 'admin') {
          const seedItem = INITIAL_INVENTORY.find((i) => i.id === entry.id);
          if (seedItem) {
            inv = { ...seedItem, updatedAt: null };
            seededMissing = true;
          }
        }
        if (!inv) continue;
        invMap[inv.id] = inv;

        const entriesForInv = deductions[entry.id];
        if (!liveOrder.stockDeducted && entriesForInv && entriesForInv.length > 0) {
          const totalToDeduct = entriesForInv.reduce(
            (sum, d) => sum + getInventoryDeductionAmount(d.amount, d.unit, inv.unit),
            0
          );
          const prevQty = clampStockQuantity(inv.quantity);
          const nextQty = clampStockQuantity(prevQty - totalToDeduct);
          if (seededMissing) {
            tx.set(entry.ref, {
              id: inv.id,
              name: clampStr(inv.name, BLUEPRINT_LIMITS.itemNameMax),
              category: inv.category,
              unit: inv.unit,
              quantity: nextQty,
              minQuantity: clampStockQuantity(inv.minQuantity),
              costPerUnit: Number(inv.costPerUnit) || 0,
              isSoda: Boolean(inv.isSoda),
              updatedAt: serverTimestamp(),
            });
          } else if (Math.abs(nextQty - prevQty) >= 0.0001) {
            tx.update(entry.ref, {
              quantity: nextQty,
              updatedAt: serverTimestamp(),
            });
          }
          if (Math.abs(nextQty - prevQty) >= 0.0001) {
            const mvPayload = buildStockMovementPayload({
              inventoryItemId: inv.id,
              inventoryItemName: inv.name,
              unit: inv.unit,
              movementType: 'baixa_pedido',
              previousQuantity: prevQty,
              newQuantity: nextQty,
              reason: `Baixa automática · Pedido #${liveOrder.orderNumber}`,
              actorUid,
              actorName,
              actorRole,
              orderId: liveOrder.id,
              orderNumber: liveOrder.orderNumber,
            });
            tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
          }
          if (nextQty <= inv.minQuantity) {
            lowStockWarnings.push(`${inv.name} (${nextQty}${inv.unit})`);
          }
        }
      }

      // Calculate updated production cost across all recipe items & extras
      for (const item of liveOrder.items) {
        for (const ing of item.recipeSnapshot) {
          if (item.removedIngredients.includes(ing.name)) continue;
          const inv = invMap[ing.inventoryItemId];
          if (inv) {
            updatedProductionCost += getRecipeIngredientCost(ing.amount, ing.unit, inv) * item.quantity;
          }
        }
        for (const ext of item.addedExtras) {
          const inv = invMap[ext.inventoryItemId];
          if (inv) {
            updatedProductionCost += getRecipeIngredientCost(ext.amount, ext.unit, inv) * item.quantity;
          }
        }
      }

      const orderUpdates: Record<string, unknown> = {
        status: 'preparo',
        stockDeducted: true,
        sodaStockDeducted: liveOrder.hasSoda ? true : liveOrder.sodaStockDeducted,
        estimatedProductionCost:
          updatedProductionCost > 0
            ? Number(updatedProductionCost.toFixed(2))
            : liveOrder.estimatedProductionCost,
        updatedAt: serverTimestamp(),
      };
      if (options?.actor?.uid && (actorRole === 'balcao' || actorRole === 'admin')) {
        orderUpdates.attendantId = clampStr(actorUid, BLUEPRINT_LIMITS.idMax);
        orderUpdates.attendantName =
          clampStr(actorName, BLUEPRINT_LIMITS.fullNameMax) || 'Atendimento';
      }
      if (options?.pixPaid) {
        orderUpdates.pixPaid = true;
      }

      tx.update(orderRef, orderUpdates);
    });

    await createNotification({
      targetRole: 'cliente',
      targetUserId: order.customerId,
      title: options?.pixPaid
        ? `Pix Confirmado — Pedido #${order.orderNumber} Na Chapa!`
        : `Pedido #${order.orderNumber} Confirmado — Na Chapa!`,
      body: options?.pixPaid
        ? 'Pagamento Pix aprovado! Seu pedido foi confirmado e já entrou em preparo na chapa.'
        : 'A cozinha da Raffinha Lanches confirmou seu pedido e ele já entrou em preparo na chapa.',
      type: 'order',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `orders/${order.id}`);
  }
}

export interface WhatsAppDeliveryNotifyResult {
  sent: boolean;
  channel: 'qr' | 'meta' | 'none';
  reason?: string;
}

export async function updateOrderStatus(
  order: Order,
  nextStatus: OrderStatus,
  actor?: { uid: string; name: string; role: UserRole }
): Promise<WhatsAppDeliveryNotifyResult | void> {
  try {
    if (nextStatus === 'cancelado') {
      const actorUid = actor?.uid || 'admin_sistema';
      const actorName =
        clampStr(actor?.name, BLUEPRINT_LIMITS.fullNameMax) || 'Administração';
      const actorRole: UserRole = actor?.role || 'admin';
      const orderRef = doc(db, 'orders', order.id);

      await runTransaction(db, async (tx) => {
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists()) throw new Error('Pedido não encontrado.');
        const liveOrder = orderSnap.data() as Order;

        if (liveOrder.stockDeducted && liveOrder.status !== 'cancelado') {
          const restorations: Record<string, { unit: MeasureUnit; amount: number }[]> = {};
          const addRestore = (invId: string, unit: MeasureUnit, amount: number) => {
            if (!invId) return;
            if (!restorations[invId]) restorations[invId] = [];
            restorations[invId].push({ unit, amount });
          };

          for (const item of liveOrder.items) {
            for (const ing of item.recipeSnapshot) {
              if (item.removedIngredients.includes(ing.name)) continue;
              addRestore(ing.inventoryItemId, ing.unit, ing.amount * item.quantity);
            }
            for (const ext of item.addedExtras) {
              addRestore(ext.inventoryItemId, ext.unit, ext.amount * item.quantity);
            }
          }

          const restoreInvIds = Object.keys(restorations);
          const invReads = await Promise.all(
            restoreInvIds.map(async (invId) => ({
              invId,
              ref: doc(db, 'inventory', invId),
              snap: await tx.get(doc(db, 'inventory', invId)),
            }))
          );

          for (const entry of invReads) {
            if (!entry.snap.exists()) continue;
            const inv = entry.snap.data() as InventoryItem;
            const totalToRestore = restorations[entry.invId].reduce(
              (sum, r) => sum + getInventoryDeductionAmount(r.amount, r.unit, inv.unit),
              0
            );
            const prevQty = clampStockQuantity(inv.quantity);
            const nextQty = clampStockQuantity(prevQty + totalToRestore);
            if (Math.abs(nextQty - prevQty) >= 0.0001) {
              tx.update(entry.ref, {
                quantity: nextQty,
                updatedAt: serverTimestamp(),
              });
              const mvPayload = buildStockMovementPayload({
                inventoryItemId: inv.id,
                inventoryItemName: inv.name,
                unit: inv.unit,
                movementType: 'ajuste_manual',
                previousQuantity: prevQty,
                newQuantity: nextQty,
                reason: `Estorno automático · Pedido #${liveOrder.orderNumber} cancelado`,
                actorUid,
                actorName,
                actorRole,
                orderId: liveOrder.id,
                orderNumber: liveOrder.orderNumber,
              });
              tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
            }
          }
        }

        const cancelUpdates: Record<string, unknown> = {
          status: 'cancelado',
          stockDeducted: false,
          sodaStockDeducted: false,
          updatedAt: serverTimestamp(),
        };
        if (actor?.uid && (actor.role === 'balcao' || actor.role === 'admin')) {
          cancelUpdates.attendantId = clampStr(actor.uid, BLUEPRINT_LIMITS.idMax);
          cancelUpdates.attendantName = actorName;
        }
        tx.update(orderRef, cancelUpdates);
      });
    } else {
      const payload: Record<string, unknown> = {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      };
      if (nextStatus === 'entregue') {
        payload.deliveredAt = serverTimestamp();
      }
      if (actor?.uid && (actor.role === 'balcao' || actor.role === 'admin')) {
        payload.attendantId = clampStr(actor.uid, BLUEPRINT_LIMITS.idMax);
        payload.attendantName =
          clampStr(actor.name, BLUEPRINT_LIMITS.fullNameMax) || 'Atendimento';
      }
      await updateDoc(doc(db, 'orders', order.id), payload);
    }

    const labels: Record<OrderStatus, string> = {
      pendente: 'Aguardando confirmação',
      confirmado: 'Confirmado pela cozinha',
      preparo: 'Em preparo na chapa',
      pronto:
        order.fulfillmentType === 'balcao'
          ? 'Pronto para retirada no balcão'
          : 'Pronto! Aguardando motoboy',
      saiu_para_entrega: 'Saiu para entrega',
      entregue: 'Entregue com sucesso',
      cancelado: 'Cancelado',
    };

    if (nextStatus === 'pronto') {
      if (order.fulfillmentType === 'balcao') {
        await createNotification({
          targetRole: 'balcao',
          title: `Pedido Balcão #${order.orderNumber} Pronto!`,
          body: `${order.customerName} — pronto para retirada no balcão.`,
          type: 'order',
        });
      } else {
        await createNotification({
          targetRole: 'motoboy',
          title: `Pedido #${order.orderNumber}: Pronto para entrega`,
          body: `Pedido #${order.orderNumber} pronto para retirada${order.hasSoda ? ' (ATENÇÃO: Contém refrigerante!)' : ''}.`,
          type: 'delivery',
        });
      }
    }

    let waResult: WhatsAppDeliveryNotifyResult | undefined;
    if (nextStatus === 'saiu_para_entrega' && order.fulfillmentType !== 'balcao') {
      waResult = await notifyOutForDeliveryViaMetaIfEnabled(
        order,
        order.motoboyName || actor?.name || 'nosso entregador'
      );
    }

    await createNotification({
      targetRole: 'cliente',
      targetUserId: order.customerId,
      title: `Pedido #${order.orderNumber}: ${labels[nextStatus]}`,
      body: `Status atualizado para: ${labels[nextStatus]}.`,
      type: nextStatus === 'pronto' || nextStatus === 'saiu_para_entrega' || nextStatus === 'entregue' ? 'delivery' : 'order',
    });

    return waResult;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
  }
}

export function normalizeCloudWorkerBaseUrl(rawUrl?: string): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host === '169.254.169.254'
    ) {
      return '';
    }
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`.slice(0, 240);
  } catch {
    return '';
  }
}

async function resolveOrderCustomerPhone(order: Order): Promise<string> {
  const direct = (order.customerPhone || '').trim();
  if (normalizePhoneDigits(direct).length >= 10) {
    return direct;
  }
  if (order.customerId && order.customerId !== 'balcao_local') {
    try {
      const infoSnap = await getDoc(doc(db, 'users', order.customerId, 'private', 'info'));
      if (infoSnap.exists()) {
        const fallbackPhone = ((infoSnap.data() as UserPrivateInfo).phone || '').trim();
        if (normalizePhoneDigits(fallbackPhone).length >= 10) {
          return fallbackPhone;
        }
      }
    } catch {
      // Ignore fallback lookup errors
    }
  }
  return '';
}

async function notifyOutForDeliveryViaMetaIfEnabled(
  order: Order,
  motoboyName: string
): Promise<WhatsAppDeliveryNotifyResult> {
  if (typeof window === 'undefined') {
    return { sent: false, channel: 'none', reason: 'Ambiente sem navegador.' };
  }
  if (order.fulfillmentType === 'balcao' || order.whatsappNotificado) {
    return { sent: false, channel: 'none', reason: 'Pedido não requer envio.' };
  }

  const resolvedPhone = await resolveOrderCustomerPhone(order);
  if (normalizePhoneDigits(resolvedPhone).length < 10) {
    return {
      sent: false,
      channel: 'none',
      reason: 'Pedido sem número de WhatsApp válido do cliente.',
    };
  }

  try {
    let fin: FinanceSettings = INITIAL_FINANCE_SETTINGS;
    try {
      const finSnap = await getDoc(doc(db, 'settings', 'finance'));
      if (finSnap.exists()) {
        fin = {
          ...INITIAL_FINANCE_SETTINGS,
          ...(finSnap.data() as Partial<FinanceSettings>),
        };
      }
    } catch {
      // Fall back to default QR WhatsApp config if settings fetch fails
    }

    if (fin.whatsappNotifyOnOutForDelivery === false || fin.whatsappProvider === 'disabled') {
      return {
        sent: false,
        channel: 'none',
        reason: 'Envio automático pelo WhatsApp está desativado na aba Gerência.',
      };
    }

    const cleanCustomer = (order.customerName || 'Cliente').trim();
    const cleanMotoboy = (motoboyName || 'nosso entregador').trim();
    const sodaNote = order.hasSoda ? ' Refrigerante conferido e incluso!' : '';
    const trocoNote =
      order.paymentMethod === 'dinheiro' && order.needsChange
        ? ` Levando troco de R$ ${order.changeAmount.toFixed(2).replace('.', ',')}.`
        : '';
    const addrNote = order.deliveryAddress?.trim()
      ? ` Endereço: ${order.deliveryAddress.trim()}.`
      : '';
    const text =
      `Olá, ${cleanCustomer}! Seu pedido #${order.orderNumber} da Raffinha Lanches acabou de sair para entrega com ${cleanMotoboy}.${sodaNote}${trocoNote}${addrNote}`;

    if (fin.whatsappProvider === 'meta_cloud') {
      const phoneNumberId = (fin.metaPhoneNumberId || '').trim();
      if (!/^\d{5,32}$/.test(phoneNumberId)) {
        return {
          sent: false,
          channel: 'meta',
          reason: 'Meta Cloud Phone Number ID inválido.',
        };
      }

      const workerBase = normalizeCloudWorkerBaseUrl(fin.metaCloudWorkerUrl);
      const sendEndpoint = workerBase
        ? `${workerBase}/whatsapp/send`
        : '/api/whatsapp/meta/send';

      const templateName = (fin.metaTemplateName || '').trim() || undefined;
      const templateLang = (fin.metaTemplateLanguage || 'pt_BR').trim();

      const res = await fetch(sendEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumberId,
          to: resolvedPhone,
          templateName,
          templateLang,
          templateLanguage: templateLang,
          customerName: cleanCustomer,
          orderCode: String(order.orderNumber),
          orderNumber: String(order.orderNumber),
          motoboyName: cleanMotoboy,
          messageText: text,
          text,
        }),
      });
      if (!res.ok) {
        return {
          sent: false,
          channel: 'meta',
          reason: 'Falha ao enviar pela API Meta.',
        };
      }
      return { sent: true, channel: 'meta' };
    }

    const res = await fetch('/api/whatsapp/qr/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: resolvedPhone,
        contactName: cleanCustomer,
        text,
      }),
    });
    let payload: { ok?: boolean; error?: string } | null = null;
    try {
      payload = (await res.json()) as { ok?: boolean; error?: string };
    } catch {
      payload = null;
    }
    if (!res.ok || payload?.ok === false) {
      return {
        sent: false,
        channel: 'qr',
        reason:
          payload?.error ||
          'WhatsApp não conectado. Leia o QR Code na aba Gerência.',
      };
    }
    return { sent: true, channel: 'qr' };
  } catch {
    return {
      sent: false,
      channel: 'qr',
      reason: 'Não foi possível contactar o servidor do WhatsApp.',
    };
  }
}

export async function motoboyConfirmPickupAndSend(params: {
  order: Order;
  motoboyUid: string;
  motoboyName: string;
}): Promise<{
  status: 'saiu_para_entrega';
  whatsappSent: boolean;
  whatsappReason?: string;
}> {
  const { order, motoboyUid, motoboyName } = params;
  const orderRef = doc(db, 'orders', order.id);

  // Find all soda deductions from items
  const sodaDeductions: Record<string, { unit: MeasureUnit; amount: number }[]> = {};
  for (const item of order.items) {
    if (!item.isSoda) continue;
    for (const ing of item.recipeSnapshot) {
      if (!sodaDeductions[ing.inventoryItemId]) sodaDeductions[ing.inventoryItemId] = [];
      sodaDeductions[ing.inventoryItemId].push({
        unit: ing.unit,
        amount: ing.amount * item.quantity,
      });
    }
  }
  const sodaInvIds = Object.keys(sodaDeductions);

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error('Pedido não encontrado.');
      const liveOrder = orderSnap.data() as Order;

      if (!liveOrder.stockDeducted && liveOrder.hasSoda && !liveOrder.sodaStockDeducted) {
        const sodaReads = await Promise.all(
          sodaInvIds.map(async (id) => ({
            id,
            ref: doc(db, 'inventory', id),
            snap: await tx.get(doc(db, 'inventory', id)),
          }))
        );
        for (const entry of sodaReads) {
          if (!entry.snap.exists()) continue;
          const inv = entry.snap.data() as InventoryItem;
          const totalToDeduct = sodaDeductions[entry.id].reduce(
            (sum, d) => sum + getInventoryDeductionAmount(d.amount, d.unit, inv.unit),
            0
          );
          const prevQty = clampStockQuantity(inv.quantity);
          const nextQty = clampStockQuantity(prevQty - totalToDeduct);
          if (Math.abs(nextQty - prevQty) >= 0.0001) {
            tx.update(entry.ref, {
              quantity: nextQty,
              updatedAt: serverTimestamp(),
            });
            const mvPayload = buildStockMovementPayload({
              inventoryItemId: inv.id,
              inventoryItemName: inv.name,
              unit: inv.unit,
              movementType: 'baixa_pedido',
              previousQuantity: prevQty,
              newQuantity: nextQty,
              reason: `Conferência bebida motoboy · Pedido #${liveOrder.orderNumber}`,
              actorUid: motoboyUid,
              actorName: motoboyName,
              actorRole: 'motoboy',
              orderId: liveOrder.id,
              orderNumber: liveOrder.orderNumber,
            });
            tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
          }
        }
      }

      tx.update(orderRef, {
        status: 'saiu_para_entrega',
        motoboyId: motoboyUid,
        motoboyName: clampStr(motoboyName, BLUEPRINT_LIMITS.fullNameMax),
        sodaConfirmedByMotoboy: true,
        sodaStockDeducted: liveOrder.hasSoda ? true : liveOrder.sodaStockDeducted,
        updatedAt: serverTimestamp(),
      });
    });

    // Automatic message to customer in app chat
    const msgId = createSafeId('msg');
    const sodaNote = order.hasSoda ? ' (Refrigerante gelado conferido e incluso!)' : '';
    const trocoNote =
      order.paymentMethod === 'dinheiro' && order.needsChange
        ? ` Levando troco de R$ ${order.changeAmount.toFixed(2).replace('.', ',')}.`
        : '';

    await setDoc(doc(db, 'messages', msgId), {
      id: msgId,
      channel: 'admin_cliente',
      threadUserId: order.customerId,
      threadUserName: clampStr(order.customerName, BLUEPRINT_LIMITS.fullNameMax),
      senderId: motoboyUid,
      senderName: clampStr(motoboyName, BLUEPRINT_LIMITS.fullNameMax),
      senderRole: 'motoboy',
      text: `Olá ${order.customerName}! Seu pedido #${order.orderNumber} saiu para entrega agora com ${motoboyName}.${sodaNote}${trocoNote}`,
      orderId: order.id,
      createdAt: serverTimestamp(),
    });

    const waResult = await notifyOutForDeliveryViaMetaIfEnabled(order, motoboyName);

    await createNotification({
      targetRole: 'cliente',
      targetUserId: order.customerId,
      title: `Pedido #${order.orderNumber} saiu para entrega!`,
      body: `${motoboyName} retirou seu pedido${order.hasSoda ? ' com refrigerante conferido' : ''} e está a caminho.`,
      type: 'delivery',
    });

    return {
      status: 'saiu_para_entrega',
      whatsappSent: waResult.sent,
      whatsappReason: waResult.reason,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `orders/${order.id}`);
  }
}

export async function claimOrderForMotoboy(params: {
  order: Order;
  motoboyUid: string;
  motoboyName: string;
  sodaConfirmed?: boolean;
}): Promise<{
  status: 'saiu_para_entrega';
  whatsappSent: boolean;
  whatsappReason?: string;
}> {
  const { order, motoboyUid, motoboyName, sodaConfirmed } = params;
  if (order.hasSoda && sodaConfirmed === false) {
    throw new Error('Confirme que pegou a(s) bebida(s) antes de coletar o pedido.');
  }
  const cleanName = clampStr(motoboyName, BLUEPRINT_LIMITS.fullNameMax) || 'Motoboy';
  const nextStatus = 'saiu_para_entrega' as const;

  try {
    const updatePayload: Record<string, unknown> = {
      status: nextStatus,
      motoboyId: clampStr(motoboyUid, BLUEPRINT_LIMITS.idMax),
      motoboyName: cleanName,
      sodaConfirmedByMotoboy: true,
      sodaStockDeducted: order.hasSoda ? true : order.sodaStockDeducted,
      updatedAt: serverTimestamp(),
    };

    await updateDoc(doc(db, 'orders', order.id), updatePayload);

    const msgId = createSafeId('msg');
    const sodaNote = order.hasSoda ? ' (Bebida conferida e inclusa!)' : '';
    const trocoNote =
      order.paymentMethod === 'dinheiro' && order.needsChange
        ? ` Levando troco de R$ ${order.changeAmount.toFixed(2).replace('.', ',')}.`
        : '';

    await setDoc(doc(db, 'messages', msgId), {
      id: msgId,
      channel: 'admin_cliente',
      threadUserId: order.customerId,
      threadUserName: clampStr(order.customerName, BLUEPRINT_LIMITS.fullNameMax),
      senderId: motoboyUid,
      senderName: cleanName,
      senderRole: 'motoboy',
      text: `Olá ${order.customerName}! Seu pedido #${order.orderNumber} está pronto e saiu para entrega agora com ${cleanName}.${sodaNote}${trocoNote}`,
      orderId: order.id,
      createdAt: serverTimestamp(),
    });

    await createNotification({
      targetRole: 'cliente',
      targetUserId: order.customerId,
      title: `Pedido #${order.orderNumber} pronto e em rota!`,
      body: `${cleanName} coletou seu pedido e já saiu para entrega.`,
      type: 'delivery',
    });

    const waResult = await notifyOutForDeliveryViaMetaIfEnabled(order, cleanName);

    await createNotification({
      targetRole: 'motoboy',
      targetUserId: motoboyUid,
      title: `Pedido #${order.orderNumber} pronto e em rota!`,
      body: `Você coletou o pedido #${order.orderNumber} (${order.customerName}) e ele já está pronto e em rota.`,
      type: 'delivery',
    });

    return {
      status: nextStatus,
      whatsappSent: waResult.sent,
      whatsappReason: waResult.reason,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
  }
}

export async function motoboyMarkDelivered(order: Order): Promise<void> {
  try {
    await updateDoc(doc(db, 'orders', order.id), {
      status: 'entregue',
      deliveredAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await createNotification({
      targetRole: 'cliente',
      targetUserId: order.customerId,
      title: `Pedido #${order.orderNumber} Entregue!`,
      body: `Pedido entregue para ${order.customerName}. Bom apetite!`,
      type: 'delivery',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
  }
}

export async function createMotoboyExpense(params: {
  motoboyId: string;
  motoboyName: string;
  category: MotoboyExpenseCategory;
  description: string;
  amount: number;
  paymentSource: MotoboyExpenseSource;
  notes?: string;
  receiptPhotoUrl?: string;
}): Promise<string> {
  const id = createSafeId('mexp');
  const cleanDesc = clampStr(params.description, 200);
  const cleanName = clampStr(params.motoboyName, BLUEPRINT_LIMITS.fullNameMax) || 'Motoboy';
  const cleanNotes = clampStr(params.notes, 400);
  const cleanPhoto =
    params.receiptPhotoUrl && params.receiptPhotoUrl.length <= 345000
      ? params.receiptPhotoUrl
      : '';
  const safeAmount = Math.max(0.01, Number(params.amount.toFixed(2)));

  try {
    const payload: Record<string, unknown> = {
      id,
      motoboyId: clampStr(params.motoboyId, BLUEPRINT_LIMITS.idMax),
      motoboyName: cleanName,
      category: params.category,
      description: cleanDesc,
      amount: safeAmount,
      paymentSource: params.paymentSource,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanNotes) {
      payload.notes = cleanNotes;
    }
    if (cleanPhoto) {
      payload.receiptPhotoUrl = cleanPhoto;
    }

    await setDoc(doc(db, 'motoboyExpenses', id), payload);

    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `motoboyExpenses/${id}`);
  }
}

export async function createCashAdjustmentWithOptionalStock(params: {
  dateKey: string;
  targetGroupId: string;
  targetGroupName: string;
  adjustmentType: CashAdjustmentType;
  description: string;
  amount: number;
  costDelta: number;
  inventoryItemId?: string;
  stockDelta?: number;
  fallbackItem?: InventoryItem;
  appliedToProfitMargin: boolean;
  appliedToStock: boolean;
  adminUid: string;
  adminName: string;
}): Promise<string> {
  const id = createSafeId('cadj');
  const safeAmount = Math.max(0, Math.min(100000, Number(params.amount.toFixed(2)) || 0));
  const safeCostDelta = Math.max(
    -100000,
    Math.min(100000, Number(params.costDelta.toFixed(2)) || 0)
  );
  const cleanDesc =
    clampStr(params.description, 200) ||
    (params.adjustmentType === 'acrescimo' ? 'Acréscimo no caixa' : 'Desconto no caixa');
  const cleanDateKey =
    /^\d{4}-\d{2}-\d{2}$/.test(params.dateKey)
      ? params.dateKey
      : new Date().toISOString().slice(0, 10);
  const cleanGroupId = clampStr(params.targetGroupId, BLUEPRINT_LIMITS.idMax) || 'caixa_geral';
  const cleanGroupName =
    clampStr(params.targetGroupName, 120) || 'Caixa Geral (Todos os Pedidos)';
  const safeStockDelta =
    params.inventoryItemId && typeof params.stockDelta === 'number' && Number.isFinite(params.stockDelta)
      ? clampDelta(params.stockDelta)
      : 0;
  const shouldUpdateStock = Boolean(
    params.appliedToStock && params.inventoryItemId && Math.abs(safeStockDelta) >= 0.0001
  );

  try {
    await runTransaction(db, async (tx) => {
      let invItemMeta:
        | { id: string; name: string; unit: MeasureUnit }
        | undefined = params.fallbackItem
        ? {
            id: params.fallbackItem.id,
            name: clampStr(params.fallbackItem.name, BLUEPRINT_LIMITS.itemNameMax),
            unit: params.fallbackItem.unit,
          }
        : undefined;

      if (shouldUpdateStock && params.inventoryItemId) {
        const invRef = doc(db, 'inventory', params.inventoryItemId);
        const snap = await tx.get(invRef);

        if (!snap.exists()) {
          const seedSource =
            params.fallbackItem ||
            INITIAL_INVENTORY.find((i) => i.id === params.inventoryItemId);
          if (!seedSource) {
            throw new Error('Insumo não encontrado no estoque.');
          }
          const prevQty = clampStockQuantity(seedSource.quantity);
          const nextQty = clampStockQuantity(prevQty + safeStockDelta);
          invItemMeta = {
            id: seedSource.id,
            name: clampStr(seedSource.name, BLUEPRINT_LIMITS.itemNameMax),
            unit: seedSource.unit,
          };

          const seedPayload: Record<string, unknown> = {
            id: seedSource.id,
            name: invItemMeta.name,
            category: seedSource.category,
            unit: seedSource.unit,
            quantity: nextQty,
            minQuantity: clampStockQuantity(seedSource.minQuantity),
            costPerUnit: Number(seedSource.costPerUnit) || 0,
            isSoda: Boolean(seedSource.isSoda),
            updatedAt: serverTimestamp(),
          };
          if (seedSource.criticalQuantity !== undefined && Number.isFinite(seedSource.criticalQuantity)) {
            seedPayload.criticalQuantity = clampStockQuantity(seedSource.criticalQuantity);
          }
          if (seedSource.normalQuantity !== undefined && Number.isFinite(seedSource.normalQuantity)) {
            seedPayload.normalQuantity = clampStockQuantity(seedSource.normalQuantity);
          }
          tx.set(invRef, seedPayload);

          if (Math.abs(nextQty - prevQty) >= 0.0001) {
            const mvPayload = buildStockMovementPayload({
              inventoryItemId: seedSource.id,
              inventoryItemName: invItemMeta.name,
              unit: seedSource.unit,
              movementType:
                safeStockDelta < 0 && params.adjustmentType === 'desconto'
                  ? 'perda_quebra'
                  : 'ajuste_manual',
              previousQuantity: prevQty,
              newQuantity: nextQty,
              reason: `Alteração no Caixa: ${cleanDesc}`,
              actorUid: params.adminUid,
              actorName: params.adminName,
              actorRole: 'admin',
            });
            tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
          }
        } else {
          const inv = snap.data() as InventoryItem;
          const prevQty = clampStockQuantity(inv.quantity);
          const nextQty = clampStockQuantity(prevQty + safeStockDelta);
          invItemMeta = {
            id: inv.id,
            name: clampStr(inv.name, BLUEPRINT_LIMITS.itemNameMax),
            unit: inv.unit,
          };

          tx.update(invRef, {
            quantity: nextQty,
            updatedAt: serverTimestamp(),
          });

          if (Math.abs(nextQty - prevQty) >= 0.0001) {
            const mvPayload = buildStockMovementPayload({
              inventoryItemId: inv.id,
              inventoryItemName: invItemMeta.name,
              unit: inv.unit,
              movementType:
                safeStockDelta < 0 && params.adjustmentType === 'desconto'
                  ? 'perda_quebra'
                  : 'ajuste_manual',
              previousQuantity: prevQty,
              newQuantity: nextQty,
              reason: `Alteração no Caixa: ${cleanDesc}`,
              actorUid: params.adminUid,
              actorName: params.adminName,
              actorRole: 'admin',
            });
            tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
          }
        }
      }

      const payload: Record<string, unknown> = {
        id,
        dateKey: cleanDateKey,
        targetGroupId: cleanGroupId,
        targetGroupName: cleanGroupName,
        adjustmentType: params.adjustmentType,
        description: cleanDesc,
        amount: safeAmount,
        costDelta: safeCostDelta,
        appliedToProfitMargin: Boolean(params.appliedToProfitMargin),
        appliedToStock: Boolean(shouldUpdateStock),
        createdByUid: clampStr(params.adminUid, BLUEPRINT_LIMITS.idMax),
        createdByName: clampStr(params.adminName, 120) || 'Administrador',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (params.inventoryItemId && invItemMeta) {
        payload.inventoryItemId = invItemMeta.id;
        payload.inventoryItemName = invItemMeta.name;
        payload.inventoryUnit = invItemMeta.unit;
        payload.stockDelta = safeStockDelta;
      }

      tx.set(doc(db, 'cashAdjustments', id), payload);
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `cashAdjustments/${id}`);
  }
}

export async function deleteCashAdjustmentWithOptionalStock(params: {
  adjustment: CashAdjustment;
  revertStock: boolean;
  adminUid: string;
  adminName: string;
}): Promise<void> {
  const { adjustment } = params;
  const adjRef = doc(db, 'cashAdjustments', adjustment.id);

  try {
    await runTransaction(db, async (tx) => {
      if (
        params.revertStock &&
        adjustment.appliedToStock &&
        adjustment.inventoryItemId &&
        typeof adjustment.stockDelta === 'number' &&
        Math.abs(adjustment.stockDelta) >= 0.0001
      ) {
        const invRef = doc(db, 'inventory', adjustment.inventoryItemId);
        const snap = await tx.get(invRef);
        if (snap.exists()) {
          const inv = snap.data() as InventoryItem;
          const prevQty = clampStockQuantity(inv.quantity);
          const nextQty = clampStockQuantity(prevQty - adjustment.stockDelta);
          tx.update(invRef, {
            quantity: nextQty,
            updatedAt: serverTimestamp(),
          });
          if (Math.abs(nextQty - prevQty) >= 0.0001) {
            const mvPayload = buildStockMovementPayload({
              inventoryItemId: inv.id,
              inventoryItemName: inv.name,
              unit: inv.unit,
              movementType: 'ajuste_manual',
              previousQuantity: prevQty,
              newQuantity: nextQty,
              reason: `Estorno Alteração no Caixa: ${adjustment.description}`,
              actorUid: params.adminUid,
              actorName: params.adminName,
              actorRole: 'admin',
            });
            tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
          }
        }
      }

      tx.delete(adjRef);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `cashAdjustments/${adjustment.id}`);
  }
}

export async function closeDailyCashRegister(params: {
  adminUid: string;
  adminName: string;
  ordersToClose: Order[];
  expensesToClose: MotoboyExpense[];
  adjustmentsToClose?: CashAdjustment[];
  ingredientsConsumed: CashClosingIngredientUsage[];
  motoboySummaries: CashClosingMotoboySummary[];
  grossSales: number;
  deliveryFeesTotal: number;
  totalIngredientsCost: number;
  motoboyCompanyExpenses: number;
  motoboyPocketExpenses: number;
  manualAdjustmentTotal?: number;
  manualAdjustmentCost?: number;
  appliedToProfitMargin?: boolean;
  appliedToStock?: boolean;
  netCashTotal: number;
  notes?: string;
}): Promise<string> {
  const closingId = createSafeId('caixa');
  const orderIds = params.ordersToClose.slice(0, 500).map((o) => o.id);
  const orderNumbers = params.ordersToClose.slice(0, 500).map((o) => o.orderNumber);
  const adjustmentsList = params.adjustmentsToClose || [];

  try {
    const closingPayload: Record<string, unknown> = {
      id: closingId,
      closedByUid: clampStr(params.adminUid, BLUEPRINT_LIMITS.idMax),
      closedByName: clampStr(params.adminName, BLUEPRINT_LIMITS.fullNameMax) || 'Administrador',
      orderNumbers,
      orderIds,
      totalOrdersCount: orderIds.length,
      grossSales: Number(params.grossSales.toFixed(2)),
      deliveryFeesTotal: Number(params.deliveryFeesTotal.toFixed(2)),
      totalIngredientsCost: Number(params.totalIngredientsCost.toFixed(2)),
      motoboyCompanyExpenses: Number(params.motoboyCompanyExpenses.toFixed(2)),
      motoboyPocketExpenses: Number(params.motoboyPocketExpenses.toFixed(2)),
      netCashTotal: Number(params.netCashTotal.toFixed(2)),
      ingredientsConsumed: params.ingredientsConsumed.slice(0, 200),
      motoboySummaries: params.motoboySummaries.slice(0, 100),
      createdAt: serverTimestamp(),
    };
    if (typeof params.manualAdjustmentTotal === 'number') {
      closingPayload.manualAdjustmentTotal = Number(params.manualAdjustmentTotal.toFixed(2));
    }
    if (typeof params.manualAdjustmentCost === 'number') {
      closingPayload.manualAdjustmentCost = Number(params.manualAdjustmentCost.toFixed(2));
    }
    if (adjustmentsList.length > 0) {
      closingPayload.adjustmentsCount = Math.min(500, adjustmentsList.length);
    }
    if (typeof params.appliedToProfitMargin === 'boolean') {
      closingPayload.appliedToProfitMargin = params.appliedToProfitMargin;
    }
    if (typeof params.appliedToStock === 'boolean') {
      closingPayload.appliedToStock = params.appliedToStock;
    }
    const cleanNotes = clampStr(params.notes, 400);
    if (cleanNotes) {
      closingPayload.notes = cleanNotes;
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'cashClosings', closingId), closingPayload);

    for (const o of params.ordersToClose.slice(0, 250)) {
      batch.update(doc(db, 'orders', o.id), {
        cashClosingId: closingId,
        updatedAt: serverTimestamp(),
      });
    }

    for (const exp of params.expensesToClose.slice(0, 150)) {
      batch.update(doc(db, 'motoboyExpenses', exp.id), {
        cashClosingId: closingId,
        updatedAt: serverTimestamp(),
      });
    }

    for (const adj of adjustmentsList.slice(0, 100)) {
      batch.update(doc(db, 'cashAdjustments', adj.id), {
        cashClosingId: closingId,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    return closingId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `cashClosings/${closingId}`);
  }
}

export async function saveInventoryItem(item: Omit<InventoryItem, 'updatedAt'>): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      id: item.id,
      name: clampStr(item.name, BLUEPRINT_LIMITS.itemNameMax),
      category: item.category,
      unit: item.unit,
      quantity: clampStockQuantity(item.quantity),
      minQuantity: clampStockQuantity(item.minQuantity),
      costPerUnit: Number(item.costPerUnit) || 0,
      isSoda: Boolean(item.isSoda),
      updatedAt: serverTimestamp(),
    };
    if (item.criticalQuantity !== undefined && Number.isFinite(item.criticalQuantity)) {
      payload.criticalQuantity = clampStockQuantity(item.criticalQuantity);
    }
    if (item.normalQuantity !== undefined && Number.isFinite(item.normalQuantity)) {
      payload.normalQuantity = clampStockQuantity(item.normalQuantity);
    }
    await setDoc(doc(db, 'inventory', item.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `inventory/${item.id}`);
  }
}

export async function adjustInventoryWithAudit(params: {
  inventoryItemId: string;
  nextQuantity?: number;
  delta?: number;
  movementType: Extract<StockMovementType, 'ajuste_manual' | 'perda_quebra' | 'entrada_compra'>;
  reason: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  nextCostPerUnit?: number;
  fallbackItem?: InventoryItem;
}): Promise<number> {
  const invRef = doc(db, 'inventory', params.inventoryItemId);
  let finalQty = 0;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(invRef);

      if (!snap.exists()) {
        const seedSource =
          params.fallbackItem ||
          INITIAL_INVENTORY.find((i) => i.id === params.inventoryItemId);
        if (!seedSource) {
          throw new Error('Insumo não encontrado no estoque.');
        }
        const prevQty = clampStockQuantity(seedSource.quantity);
        const rawNext =
          typeof params.delta === 'number'
            ? prevQty + params.delta
            : (params.nextQuantity ?? prevQty);
        const nextQty = clampStockQuantity(rawNext);
        finalQty = nextQty;

        const seedPayload: Record<string, unknown> = {
          id: seedSource.id,
          name: clampStr(seedSource.name, BLUEPRINT_LIMITS.itemNameMax),
          category: seedSource.category,
          unit: seedSource.unit,
          quantity: nextQty,
          minQuantity: clampStockQuantity(seedSource.minQuantity),
          costPerUnit:
            params.nextCostPerUnit !== undefined &&
            Number.isFinite(params.nextCostPerUnit) &&
            params.nextCostPerUnit >= 0
              ? Number(params.nextCostPerUnit.toFixed(seedSource.unit === 'g' ? 4 : 2))
              : Number(seedSource.costPerUnit) || 0,
          isSoda: Boolean(seedSource.isSoda),
          updatedAt: serverTimestamp(),
        };
        if (seedSource.criticalQuantity !== undefined && Number.isFinite(seedSource.criticalQuantity)) {
          seedPayload.criticalQuantity = clampStockQuantity(seedSource.criticalQuantity);
        }
        if (seedSource.normalQuantity !== undefined && Number.isFinite(seedSource.normalQuantity)) {
          seedPayload.normalQuantity = clampStockQuantity(seedSource.normalQuantity);
        }
        tx.set(invRef, seedPayload);

        if (Math.abs(nextQty - prevQty) >= 0.0001) {
          const mvPayload = buildStockMovementPayload({
            inventoryItemId: seedSource.id,
            inventoryItemName: seedSource.name,
            unit: seedSource.unit,
            movementType: params.movementType,
            previousQuantity: prevQty,
            newQuantity: nextQty,
            reason: params.reason,
            actorUid: params.actorUid,
            actorName: params.actorName,
            actorRole: params.actorRole,
          });
          tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
        }
        return;
      }

      const inv = snap.data() as InventoryItem;
      const prevQty = clampStockQuantity(inv.quantity);
      const rawNext =
        typeof params.delta === 'number'
          ? prevQty + params.delta
          : (params.nextQuantity ?? prevQty);
      const nextQty = clampStockQuantity(rawNext);
      finalQty = nextQty;

      const updates: Record<string, unknown> = {
        quantity: nextQty,
        updatedAt: serverTimestamp(),
      };
      if (
        params.nextCostPerUnit !== undefined &&
        Number.isFinite(params.nextCostPerUnit) &&
        params.nextCostPerUnit >= 0
      ) {
        updates.costPerUnit = Number(params.nextCostPerUnit.toFixed(inv.unit === 'g' ? 4 : 2));
      }
      tx.update(invRef, updates);

      if (Math.abs(nextQty - prevQty) >= 0.0001) {
        const mvPayload = buildStockMovementPayload({
          inventoryItemId: inv.id,
          inventoryItemName: inv.name,
          unit: inv.unit,
          movementType: params.movementType,
          previousQuantity: prevQty,
          newQuantity: nextQty,
          reason: params.reason,
          actorUid: params.actorUid,
          actorName: params.actorName,
          actorRole: params.actorRole,
        });
        tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
      }
    });
    return finalQty;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `inventory/${params.inventoryItemId}`);
  }
}

export async function saveInventoryItemWithAudit(params: {
  item: Omit<InventoryItem, 'updatedAt'>;
  reason?: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
}): Promise<void> {
  const { item } = params;
  const invRef = doc(db, 'inventory', item.id);
  const nextQty = clampStockQuantity(item.quantity);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(invRef);
      const existed = snap.exists();
      const prevQty = existed ? clampStockQuantity((snap.data() as InventoryItem).quantity) : 0;

      const payload: Record<string, unknown> = {
        id: item.id,
        name: clampStr(item.name, BLUEPRINT_LIMITS.itemNameMax),
        category: item.category,
        unit: item.unit,
        quantity: nextQty,
        minQuantity: clampStockQuantity(item.minQuantity),
        costPerUnit: Number(item.costPerUnit) || 0,
        isSoda: Boolean(item.isSoda),
        updatedAt: serverTimestamp(),
      };
      if (item.criticalQuantity !== undefined && Number.isFinite(item.criticalQuantity)) {
        payload.criticalQuantity = clampStockQuantity(item.criticalQuantity);
      }
      if (item.normalQuantity !== undefined && Number.isFinite(item.normalQuantity)) {
        payload.normalQuantity = clampStockQuantity(item.normalQuantity);
      }
      tx.set(invRef, payload);

      const delta = nextQty - prevQty;
      if ((!existed && nextQty > 0) || (existed && Math.abs(delta) >= 0.0001)) {
        const mvPayload = buildStockMovementPayload({
          inventoryItemId: item.id,
          inventoryItemName: clampStr(item.name, BLUEPRINT_LIMITS.itemNameMax),
          unit: item.unit,
          movementType: !existed ? 'entrada_compra' : 'ajuste_manual',
          previousQuantity: prevQty,
          newQuantity: nextQty,
          reason:
            params.reason ||
            (!existed ? 'Cadastro inicial de insumo em estoque' : 'Edição manual de insumo'),
          actorUid: params.actorUid,
          actorName: params.actorName,
          actorRole: params.actorRole,
        });
        tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `inventory/${item.id}`);
  }
}

export async function saveStockThresholdsBatch(
  updates: {
    id: string;
    criticalQuantity: number;
    minQuantity: number;
    normalQuantity: number;
  }[]
): Promise<void> {
  if (updates.length === 0) return;
  try {
    for (let i = 0; i < updates.length; i += 400) {
      const chunk = updates.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const upd of chunk) {
        const safeCritical = clampStockQuantity(upd.criticalQuantity);
        const safeNormal = clampStockQuantity(Math.max(upd.normalQuantity, safeCritical));
        const safeMin = clampStockQuantity(Math.max(upd.minQuantity, safeCritical));
        batch.update(doc(db, 'inventory', upd.id), {
          criticalQuantity: safeCritical,
          minQuantity: safeMin,
          normalQuantity: safeNormal,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'inventory/thresholds');
  }
}

export async function migrateLegacyGramsInventoryToKg(
  items: InventoryItem[]
): Promise<number> {
  const legacyItems = items.filter((i) => i.unit === 'g');
  if (legacyItems.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    for (const item of legacyItems) {
      const converted = convertLegacyGramItemToKg(item);
      batch.set(doc(db, 'inventory', item.id), {
        ...converted,
        name: clampStr(converted.name, BLUEPRINT_LIMITS.itemNameMax),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return legacyItems.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'inventory/migrate_kg');
  }
}

export async function deleteInventoryItem(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'inventory', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `inventory/${id}`);
  }
}

export async function recordInventoryPurchaseEntry(params: {
  inventoryItemId: string;
  supplierName: string;
  invoiceNumber?: string;
  quantityAdded: number;
  totalCost: number;
  recordedByUid: string;
  recordedByName: string;
  notes?: string;
}): Promise<{ newQuantity: number; newAverageCost: number }> {
  const entryId = createSafeId('purch');
  const invRef = doc(db, 'inventory', params.inventoryItemId);
  const entryRef = doc(db, 'purchaseEntries', entryId);

  const safeAdded = clampStockQuantity(params.quantityAdded);
  if (safeAdded <= 0) {
    throw new Error('A quantidade comprada deve ser maior que zero.');
  }
  const safeTotalCost = Math.max(0, Number(params.totalCost.toFixed(2)));
  const unitCost = Number((safeTotalCost / safeAdded).toFixed(4));

  try {
    let resultQty = 0;
    let resultAvgCost = 0;

    await runTransaction(db, async (tx) => {
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists()) {
        throw new Error('Insumo não encontrado no estoque.');
      }
      const inv = invSnap.data() as InventoryItem;
      const prevQty = Math.max(0, Number(inv.quantity) || 0);
      const prevCost = Math.max(0, Number(inv.costPerUnit) || 0);

      const newQty = clampStockQuantity(prevQty + safeAdded);
      const currentValue = prevQty * prevCost;
      const rawAvg =
        newQty > 0 ? (currentValue + safeTotalCost) / newQty : unitCost;
      const newAvgCost = Number(rawAvg.toFixed(inv.unit === 'g' ? 4 : 2));

      tx.update(invRef, {
        quantity: newQty,
        costPerUnit: newAvgCost,
        updatedAt: serverTimestamp(),
      });

      const entryPayload: Record<string, unknown> = {
        id: entryId,
        inventoryItemId: inv.id,
        inventoryItemName: clampStr(inv.name, BLUEPRINT_LIMITS.itemNameMax),
        unit: inv.unit,
        supplierName: clampStr(params.supplierName, 120) || 'Fornecedor',
        quantityAdded: safeAdded,
        totalCost: safeTotalCost,
        unitCost: Number(unitCost.toFixed(inv.unit === 'g' ? 4 : 2)),
        previousQuantity: clampStockQuantity(prevQty),
        newQuantity: newQty,
        previousCostPerUnit: prevCost,
        newAverageCostPerUnit: newAvgCost,
        recordedByUid: clampStr(params.recordedByUid, BLUEPRINT_LIMITS.idMax),
        recordedByName: clampStr(params.recordedByName, 120) || 'Administrador',
        createdAt: serverTimestamp(),
      };
      if (params.invoiceNumber?.trim()) {
        entryPayload.invoiceNumber = clampStr(params.invoiceNumber, 60);
      }
      if (params.notes?.trim()) {
        entryPayload.notes = clampStr(params.notes, 400);
      }

      tx.set(entryRef, entryPayload);

      if (Math.abs(newQty - prevQty) >= 0.0001) {
        const invoiceNote = params.invoiceNumber?.trim()
          ? `NF ${params.invoiceNumber.trim()} · `
          : '';
        const mvPayload = buildStockMovementPayload({
          inventoryItemId: inv.id,
          inventoryItemName: inv.name,
          unit: inv.unit,
          movementType: 'entrada_compra',
          previousQuantity: prevQty,
          newQuantity: newQty,
          reason: `${invoiceNote}Compra · ${clampStr(params.supplierName, 120) || 'Fornecedor'}`,
          actorUid: params.recordedByUid,
          actorName: params.recordedByName,
          actorRole: 'admin',
          purchaseEntryId: entryId,
        });
        tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
      }

      resultQty = newQty;
      resultAvgCost = newAvgCost;
    });

    return { newQuantity: resultQty, newAverageCost: resultAvgCost };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `purchaseEntries/${entryId}`);
  }
}

export async function saveMenuItem(item: Omit<MenuItem, 'updatedAt'>): Promise<void> {
  try {
    await setDoc(doc(db, 'menuItems', item.id), {
      ...item,
      name: clampStr(item.name, BLUEPRINT_LIMITS.itemNameMax),
      description: clampStr(item.description, BLUEPRINT_LIMITS.descriptionMax),
      imageUrl: clampStr(item.imageUrl, BLUEPRINT_LIMITS.imageUrlMax),
      recipe: item.recipe.slice(0, BLUEPRINT_LIMITS.recipeMax),
      extras: item.extras.slice(0, BLUEPRINT_LIMITS.extrasMax),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `menuItems/${item.id}`);
  }
}

export async function deleteMenuItem(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'menuItems', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `menuItems/${id}`);
  }
}

export async function saveFinanceSettings(settings: Omit<FinanceSettings, 'updatedAt'>): Promise<void> {
  try {
    const cleanPayload: Record<string, unknown> = {
      fixedExpenses: (settings.fixedExpenses || []).slice(0, BLUEPRINT_LIMITS.fixedExpensesMax),
      estimatedMonthlyOrders: Math.max(1, Number(settings.estimatedMonthlyOrders) || 1),
      deliveryFee: Math.max(0, Number(settings.deliveryFee) || 0),
      updatedAt: serverTimestamp(),
    };

    if (typeof settings.storeOpen === 'boolean') {
      cleanPayload.storeOpen = settings.storeOpen;
    }
    if (typeof settings.autoScheduleEnabled === 'boolean') {
      cleanPayload.autoScheduleEnabled = settings.autoScheduleEnabled;
    }
    if (Array.isArray(settings.openingHours)) {
      cleanPayload.openingHours = normalizeOpeningHours(settings.openingHours);
    }
    if (typeof settings.closedMessage === 'string') {
      cleanPayload.closedMessage = settings.closedMessage.trim().slice(0, 240);
    }
    if (typeof settings.estimatedMinutesMin === 'number' && Number.isFinite(settings.estimatedMinutesMin)) {
      cleanPayload.estimatedMinutesMin = Math.min(300, Math.max(5, Math.round(settings.estimatedMinutesMin)));
    }
    if (typeof settings.estimatedMinutesMax === 'number' && Number.isFinite(settings.estimatedMinutesMax)) {
      const minVal = typeof cleanPayload.estimatedMinutesMin === 'number' ? cleanPayload.estimatedMinutesMin : 5;
      cleanPayload.estimatedMinutesMax = Math.min(360, Math.max(minVal, Math.round(settings.estimatedMinutesMax)));
    }
    if (typeof settings.pixKey === 'string') {
      cleanPayload.pixKey = settings.pixKey.trim().slice(0, 140);
    }
    if (typeof settings.pixMerchantName === 'string') {
      cleanPayload.pixMerchantName = settings.pixMerchantName.trim().slice(0, 40);
    }
    if (typeof settings.pixMerchantCity === 'string') {
      cleanPayload.pixMerchantCity = settings.pixMerchantCity.trim().slice(0, 30);
    }
    if (
      settings.deliveryFeeMode === 'fixed' ||
      settings.deliveryFeeMode === 'neighborhood' ||
      settings.deliveryFeeMode === 'distance'
    ) {
      cleanPayload.deliveryFeeMode = settings.deliveryFeeMode;
    }
    if (Array.isArray(settings.neighborhoodFees)) {
      cleanPayload.neighborhoodFees = settings.neighborhoodFees
        .filter((rule) => rule && typeof rule.neighborhood === 'string' && rule.neighborhood.trim().length > 0)
        .slice(0, BLUEPRINT_LIMITS.neighborhoodFeesMax)
        .map((rule) => ({
          id: rule.id || createSafeId('nbh'),
          neighborhood: rule.neighborhood.trim().slice(0, 80),
          fee: Math.max(0, Number(rule.fee) || 0),
        }));
    }
    if (typeof settings.storeAddress === 'string') {
      cleanPayload.storeAddress = settings.storeAddress.trim().slice(0, 240);
    }
    if (typeof settings.storeLat === 'number' && Number.isFinite(settings.storeLat)) {
      cleanPayload.storeLat = Math.max(-90, Math.min(90, settings.storeLat));
    }
    if (typeof settings.storeLng === 'number' && Number.isFinite(settings.storeLng)) {
      cleanPayload.storeLng = Math.max(-180, Math.min(180, settings.storeLng));
    }
    if (typeof settings.distanceBaseFee === 'number' && Number.isFinite(settings.distanceBaseFee)) {
      cleanPayload.distanceBaseFee = Math.max(0, Math.min(1000, settings.distanceBaseFee));
    }
    if (typeof settings.distanceBaseKm === 'number' && Number.isFinite(settings.distanceBaseKm)) {
      cleanPayload.distanceBaseKm = Math.max(0, Math.min(200, settings.distanceBaseKm));
    }
    if (typeof settings.distanceFeePerKm === 'number' && Number.isFinite(settings.distanceFeePerKm)) {
      cleanPayload.distanceFeePerKm = Math.max(0, Math.min(200, settings.distanceFeePerKm));
    }
    if (typeof settings.maxDeliveryRadiusKm === 'number' && Number.isFinite(settings.maxDeliveryRadiusKm)) {
      cleanPayload.maxDeliveryRadiusKm = Math.max(0, Math.min(200, settings.maxDeliveryRadiusKm));
    }
    if (
      settings.whatsappProvider === 'evolution' ||
      settings.whatsappProvider === 'meta_cloud' ||
      settings.whatsappProvider === 'disabled'
    ) {
      cleanPayload.whatsappProvider = settings.whatsappProvider;
    }
    if (typeof settings.whatsappSenderPhone === 'string') {
      cleanPayload.whatsappSenderPhone = settings.whatsappSenderPhone.trim().slice(0, 24);
    }
    if (typeof settings.whatsappNotifyOnOutForDelivery === 'boolean') {
      cleanPayload.whatsappNotifyOnOutForDelivery = settings.whatsappNotifyOnOutForDelivery;
    }
    if (Array.isArray(settings.whatsappQuickReplies)) {
      cleanPayload.whatsappQuickReplies = settings.whatsappQuickReplies
        .filter(
          (item) =>
            item &&
            typeof item.label === 'string' &&
            item.label.trim().length > 0 &&
            typeof item.text === 'string' &&
            item.text.trim().length > 0
        )
        .slice(0, BLUEPRINT_LIMITS.whatsappQuickRepliesMax)
        .map((item) => ({
          id:
            item.id && BLUEPRINT_LIMITS.idPattern.test(item.id)
              ? item.id.slice(0, 80)
              : createSafeId('qr'),
          label: item.label.trim().slice(0, BLUEPRINT_LIMITS.quickReplyLabelMax),
          text: item.text.trim().slice(0, BLUEPRINT_LIMITS.messageTextMax),
        }));
    }
    if (typeof settings.metaPhoneNumberId === 'string') {
      cleanPayload.metaPhoneNumberId = settings.metaPhoneNumberId.trim().slice(0, 64);
    }
    if (typeof settings.metaWabaId === 'string') {
      cleanPayload.metaWabaId = settings.metaWabaId.trim().slice(0, 64);
    }
    if (typeof settings.metaVerifiedName === 'string') {
      cleanPayload.metaVerifiedName = settings.metaVerifiedName.trim().slice(0, 120);
    }
    if (typeof settings.metaTemplateName === 'string') {
      cleanPayload.metaTemplateName = settings.metaTemplateName.trim().slice(0, 80);
    }
    if (typeof settings.metaTemplateLanguage === 'string') {
      cleanPayload.metaTemplateLanguage =
        settings.metaTemplateLanguage.trim().slice(0, 16) || 'pt_BR';
    }
    if (typeof settings.metaCloudWorkerUrl === 'string') {
      cleanPayload.metaCloudWorkerUrl = normalizeCloudWorkerBaseUrl(
        settings.metaCloudWorkerUrl
      );
    }
    if (typeof settings.cashAlterationEnabled === 'boolean') {
      cleanPayload.cashAlterationEnabled = settings.cashAlterationEnabled;
    }
    if (typeof settings.cashAffectProfitMargin === 'boolean') {
      cleanPayload.cashAffectProfitMargin = settings.cashAffectProfitMargin;
    }
    if (typeof settings.cashAffectStock === 'boolean') {
      cleanPayload.cashAffectStock = settings.cashAffectStock;
    }

    await setDoc(doc(db, 'settings', 'finance'), cleanPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/finance');
  }
}

export async function sendChatMessage(params: {
  channel: ChatChannel;
  threadUserId: string;
  threadUserName: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  text: string;
  orderId?: string;
}): Promise<void> {
  const id = createSafeId('msg');
  try {
    const payload: Record<string, unknown> = {
      id,
      channel: params.channel,
      threadUserId: clampStr(params.threadUserId, BLUEPRINT_LIMITS.idMax),
      threadUserName: clampStr(params.threadUserName, BLUEPRINT_LIMITS.fullNameMax),
      senderId: clampStr(params.senderId, BLUEPRINT_LIMITS.idMax),
      senderName: clampStr(params.senderName, BLUEPRINT_LIMITS.fullNameMax),
      senderRole: params.senderRole,
      text: clampStr(params.text, BLUEPRINT_LIMITS.messageTextMax),
      createdAt: serverTimestamp(),
    };
    if (params.orderId) {
      payload.orderId = clampStr(params.orderId, BLUEPRINT_LIMITS.idMax);
    }
    await setDoc(doc(db, 'messages', id), payload);

    await createNotification({
      targetRole:
        params.senderRole === 'admin'
          ? params.channel === 'admin_motoboy'
            ? 'motoboy'
            : 'cliente'
          : params.senderRole === 'motoboy' && params.channel === 'admin_cliente'
          ? 'cliente'
          : 'admin',
      targetUserId:
        params.senderRole === 'admin' ||
        (params.senderRole === 'motoboy' && params.channel === 'admin_cliente')
          ? params.threadUserId
          : undefined,
      title:
        params.senderRole === 'admin' ||
        (params.senderRole === 'motoboy' && params.channel === 'admin_cliente')
          ? `Nova mensagem de ${params.senderName}`
          : `Chat ${params.senderRole === 'motoboy' ? 'Motoboy' : 'Cliente'}: ${params.senderName}`,
      body: clampStr(params.text, 140),
      type: 'message',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `messages/${id}`);
  }
}

export async function deleteChatConversation(
  channel: ChatChannel,
  threadUserId: string
): Promise<number> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'messages'),
        where('channel', '==', channel),
        where('threadUserId', '==', threadUserId)
      )
    );
    if (snap.empty) return 0;

    let deleted = 0;
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const chunk = docs.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const d of chunk) {
        batch.delete(d.ref);
        deleted += 1;
      }
      await batch.commit();
    }
    return deleted;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `messages/${channel}_${threadUserId}`);
  }
}

export async function purgeExpiredMessagesAndNotifications(
  cutoffMs: number
): Promise<void> {
  const cutoffTs = Timestamp.fromMillis(cutoffMs);
  try {
    const [msgSnap, notifSnap] = await Promise.all([
      getDocs(query(collection(db, 'messages'), where('createdAt', '<', cutoffTs))),
      getDocs(query(collection(db, 'notifications'), where('createdAt', '<', cutoffTs))),
    ]);

    const refsToDelete = [...msgSnap.docs.map((d) => d.ref), ...notifSnap.docs.map((d) => d.ref)];
    for (let i = 0; i < refsToDelete.length; i += 400) {
      const chunk = refsToDelete.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch {
    // Silent cleanup failure if offline or permission skipped
  }
}

export async function updateUserAccountRole(params: {
  targetUser: UserProfile;
  newRole: UserRole;
  adminUid: string;
}): Promise<void> {
  const { targetUser, newRole, adminUid } = params;
  try {
    if (newRole !== 'admin') {
      const targetInfo = await fetchUserPrivateInfoForAdmin(targetUser.uid);
      if (
        (targetInfo?.email || '').trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL ||
        normalizePhoneDigits(targetInfo?.phone || '') === BOOTSTRAP_ADMIN_PHONE_DIGITS
      ) {
        throw new Error('O administrador principal não pode perder o cargo de Administrador.');
      }
    }

    await updateDoc(doc(db, 'users', targetUser.uid), {
      role: newRole,
      updatedAt: serverTimestamp(),
    });

    if (newRole === 'admin') {
      await setDoc(doc(db, 'admins', targetUser.uid), {
        uid: targetUser.uid,
        grantedBy: adminUid,
        createdAt: serverTimestamp(),
      });
    } else if (targetUser.uid !== adminUid) {
      try {
        await deleteDoc(doc(db, 'admins', targetUser.uid));
      } catch {
        // Ignore if doc did not exist
      }
      await removeLinkedAdminMarkers(targetUser.uid, adminUid);
    }
    if (newRole !== targetUser.role) {
      await removeLinkedStaffMarkers(targetUser.uid);
    }

    const roleLabel =
      newRole === 'admin'
        ? 'Administrador'
        : newRole === 'motoboy'
        ? 'Motoboy'
        : newRole === 'balcao'
        ? 'Atendente Balcão'
        : 'Cliente';

    await createNotification({
      targetRole: newRole,
      targetUserId: targetUser.uid,
      title: 'Tipo de conta atualizado',
      body: `${targetUser.displayName}, seu perfil foi alterado para ${roleLabel} pelo administrador.`,
      type: 'role',
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('administrador principal')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function fetchUserPrivateInfoForAdmin(uid: string): Promise<UserPrivateInfo | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
    return snap.exists() ? (snap.data() as UserPrivateInfo) : null;
  } catch {
    return null;
  }
}

export async function fetchUserPrivateInfoForLogin(uid: string): Promise<UserPrivateInfo | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
    return snap.exists() ? (snap.data() as UserPrivateInfo) : null;
  } catch {
    return null;
  }
}

export async function verifyUserAccessPassword(
  password: string,
  privateInfo?: UserPrivateInfo | null
): Promise<boolean> {
  const cleanPwd = password.trim();
  if (!cleanPwd || !privateInfo?.accessPasswordHash || !privateInfo?.accessPasswordSalt) {
    return false;
  }
  const computed = await hashAdminPin(cleanPwd, privateInfo.accessPasswordSalt);
  return computed === privateInfo.accessPasswordHash;
}

export async function updateUserAccountDetails(params: {
  uid: string;
  fullName: string;
  cpf: string;
  email?: string;
  phone: string;
  address: string;
  savedAddresses?: SavedAddressEntry[];
  newAccessPassword?: string;
  currentRole?: UserRole;
  newRole?: UserRole;
  adminUid?: string;
}): Promise<void> {
  const {
    uid,
    fullName,
    cpf,
    email,
    phone,
    address,
    savedAddresses,
    newAccessPassword,
    currentRole,
    newRole,
    adminUid,
  } = params;
  const cleanName = clampStr(fullName, BLUEPRINT_LIMITS.fullNameMax);
  const displayName = clampStr(cleanName, BLUEPRINT_LIMITS.displayNameMax) || 'Cliente';
  const cleanCpf = clampStr(cpf, BLUEPRINT_LIMITS.cpfMax);
  const cleanPhone = clampStr(phone, BLUEPRINT_LIMITS.phoneMax);
  const nextPhoneDigits = normalizePhoneDigits(cleanPhone);
  const cleanAddress = clampStr(address, BLUEPRINT_LIMITS.addressMax);
  const cleanSavedAddresses =
    savedAddresses !== undefined ? sanitizeSavedAddresses(savedAddresses) : undefined;
  const trimmedNewPassword = (newAccessPassword || '').trim();

  if (trimmedNewPassword.length > 0 && trimmedNewPassword.length < 4) {
    throw new Error('A senha manual de acesso deve ter pelo menos 4 caracteres.');
  }

  let nextPasswordFields: { accessPasswordHash: string; accessPasswordSalt: string } | null = null;
  if (trimmedNewPassword.length >= 4) {
    const accessPasswordSalt = generateAdminPinSalt();
    const accessPasswordHash = await hashAdminPin(trimmedNewPassword, accessPasswordSalt);
    nextPasswordFields = { accessPasswordHash, accessPasswordSalt };
  }

  try {
    const infoRef = doc(db, 'users', uid, 'private', 'info');
    const infoSnap = await getDoc(infoRef);
    const existingInfo = infoSnap.exists() ? (infoSnap.data() as UserPrivateInfo) : null;
    const previousEmail = (existingInfo?.email || '').trim().toLowerCase();
    const cleanEmail =
      email !== undefined
        ? clampStr(email, BLUEPRINT_LIMITS.emailMax).toLowerCase()
        : previousEmail;
    const previousPhoneDigits = normalizePhoneDigits(existingInfo?.phone || '');
    const roleChanged = Boolean(adminUid && newRole && currentRole && newRole !== currentRole);

    if (
      !adminUid &&
      nextPhoneDigits === BOOTSTRAP_ADMIN_PHONE_DIGITS &&
      previousPhoneDigits !== BOOTSTRAP_ADMIN_PHONE_DIGITS
    ) {
      throw new Error(
        `O número ${BOOTSTRAP_ADMIN_PHONE} é reservado ao Administrador principal.`
      );
    }

    if (
      roleChanged &&
      newRole !== 'admin' &&
      (cleanEmail === BOOTSTRAP_ADMIN_EMAIL ||
        previousPhoneDigits === BOOTSTRAP_ADMIN_PHONE_DIGITS ||
        nextPhoneDigits === BOOTSTRAP_ADMIN_PHONE_DIGITS)
    ) {
      throw new Error('O administrador principal não pode perder o cargo de Administrador.');
    }

    if (nextPhoneDigits.length >= 8) {
      const nextPhoneHash = await hashPhone(nextPhoneDigits);
      const existingPhoneSnap = await getDoc(doc(db, 'phoneLookups', nextPhoneHash));
      if (existingPhoneSnap.exists()) {
        const lookupData = existingPhoneSnap.data() as { userId?: string };
        if (lookupData.userId && lookupData.userId !== uid) {
          const linkedUserSnap = await getDoc(doc(db, 'users', lookupData.userId));
          if (linkedUserSnap.exists()) {
            throw new Error(
              'Este número de celular já está cadastrado em outra conta.'
            );
          }
        }
      }
    }

    const userUpdates: Record<string, unknown> = {
      displayName,
      updatedAt: serverTimestamp(),
    };
    if (roleChanged && newRole) {
      userUpdates.role = newRole;
    }
    await updateDoc(doc(db, 'users', uid), userUpdates);

    if (infoSnap.exists()) {
      const infoPatch: Record<string, unknown> = {
        fullName: cleanName,
        cpf: cleanCpf,
        email: cleanEmail,
        phone: cleanPhone,
        address: cleanAddress,
        updatedAt: serverTimestamp(),
      };
      if (cleanSavedAddresses !== undefined) {
        infoPatch.savedAddresses = cleanSavedAddresses;
      }
      if (nextPasswordFields) {
        infoPatch.accessPasswordHash = nextPasswordFields.accessPasswordHash;
        infoPatch.accessPasswordSalt = nextPasswordFields.accessPasswordSalt;
      }
      await updateDoc(infoRef, infoPatch);
    } else {
      await setDoc(infoRef, {
        uid,
        fullName: cleanName,
        cpf: cleanCpf,
        email: cleanEmail,
        phone: cleanPhone,
        address: cleanAddress,
        ...(cleanSavedAddresses !== undefined ? { savedAddresses: cleanSavedAddresses } : {}),
        ...(nextPasswordFields || {}),
        updatedAt: serverTimestamp(),
      });
    }

    if (previousEmail && previousEmail !== cleanEmail) {
      try {
        const oldHash = await hashEmail(previousEmail);
        const oldLookupRef = doc(db, 'emailLookups', oldHash);
        const oldLookupSnap = await getDoc(oldLookupRef);
        if (oldLookupSnap.exists()) {
          const oldLookupData = oldLookupSnap.data() as { userId?: string };
          if (!oldLookupData.userId || oldLookupData.userId === uid) {
            await deleteDoc(oldLookupRef);
          }
        }
      } catch {
        // Ignore old lookup cleanup failures
      }
    }

    if (cleanEmail) {
      const emailHash = await hashEmail(cleanEmail);
      const lookupRef = doc(db, 'emailLookups', emailHash);
      const lookupSnap = await getDoc(lookupRef);
      if (!lookupSnap.exists()) {
        await setDoc(lookupRef, {
          id: emailHash,
          userId: uid,
          displayName,
          createdAt: serverTimestamp(),
        });
      } else {
        const lookupData = lookupSnap.data() as { userId?: string };
        if (lookupData.userId && lookupData.userId !== uid) {
          const linkedUserSnap = await getDoc(doc(db, 'users', lookupData.userId));
          if (!linkedUserSnap.exists()) {
            await setDoc(lookupRef, {
              id: emailHash,
              userId: uid,
              displayName,
              createdAt: serverTimestamp(),
            });
          }
        }
      }
    }

    if (previousPhoneDigits.length >= 8 && previousPhoneDigits !== nextPhoneDigits) {
      try {
        const oldPhoneHash = await hashPhone(previousPhoneDigits);
        const oldPhoneRef = doc(db, 'phoneLookups', oldPhoneHash);
        const oldPhoneSnap = await getDoc(oldPhoneRef);
        if (oldPhoneSnap.exists()) {
          const oldLookupData = oldPhoneSnap.data() as { userId?: string };
          if (!oldLookupData.userId || oldLookupData.userId === uid) {
            await deleteDoc(oldPhoneRef);
          }
        }
      } catch {
        // Ignore old phone lookup cleanup failures
      }
    }

    if (nextPhoneDigits.length >= 8) {
      const phoneHash = await hashPhone(nextPhoneDigits);
      const phoneLookupRef = doc(db, 'phoneLookups', phoneHash);
      const phoneLookupSnap = await getDoc(phoneLookupRef);
      if (!phoneLookupSnap.exists()) {
        await setDoc(phoneLookupRef, {
          id: phoneHash,
          userId: uid,
          displayName,
          createdAt: serverTimestamp(),
        });
      } else {
        const lookupData = phoneLookupSnap.data() as { userId?: string };
        if (lookupData.userId && lookupData.userId !== uid) {
          const linkedUserSnap = await getDoc(doc(db, 'users', lookupData.userId));
          if (!linkedUserSnap.exists()) {
            await setDoc(phoneLookupRef, {
              id: phoneHash,
              userId: uid,
              displayName,
              createdAt: serverTimestamp(),
            });
          }
        }
      }
    }

    if (roleChanged && newRole && adminUid) {
      if (newRole === 'admin') {
        await setDoc(doc(db, 'admins', uid), {
          uid,
          grantedBy: adminUid,
          createdAt: serverTimestamp(),
        });
      } else if (
        uid !== adminUid &&
        cleanEmail !== BOOTSTRAP_ADMIN_EMAIL &&
        nextPhoneDigits !== BOOTSTRAP_ADMIN_PHONE_DIGITS
      ) {
        try {
          await deleteDoc(doc(db, 'admins', uid));
        } catch {
          // Ignore if doc did not exist
        }
        await removeLinkedAdminMarkers(uid, adminUid);
      }
      await removeLinkedStaffMarkers(uid);

      const roleLabel =
        newRole === 'admin'
          ? 'Administrador'
          : newRole === 'motoboy'
          ? 'Motoboy'
          : newRole === 'balcao'
          ? 'Atendente Balcão'
          : 'Cliente';
      await createNotification({
        targetRole: newRole,
        targetUserId: uid,
        title: 'Tipo de conta atualizado',
        body: `${displayName}, seu perfil foi alterado para ${roleLabel} pelo administrador.`,
        type: 'role',
      });
    }
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('cadastrado em outra conta') ||
        err.message.includes('reservado ao Administrador') ||
        err.message.includes('administrador principal'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function adminCreateUserAccount(params: {
  fullName: string;
  phone: string;
  cpf?: string;
  address?: string;
  role: UserRole;
  accessPassword?: string;
  adminUid: string;
}): Promise<{ uid: string; privateInfo: UserPrivateInfo }> {
  const {
    fullName,
    phone,
    cpf = '',
    address = '',
    role,
    accessPassword = '',
    adminUid,
  } = params;

  const cleanName = clampStr(fullName, BLUEPRINT_LIMITS.fullNameMax);
  if (cleanName.length < 2) {
    throw new Error('Informe o nome completo do usuário (mínimo 2 caracteres).');
  }
  const displayName = clampStr(cleanName, BLUEPRINT_LIMITS.displayNameMax) || cleanName;

  const normalizedPhone = normalizePhoneDigits(phone);
  if (normalizedPhone.length < 10) {
    throw new Error('Informe um número de celular válido com DDD.');
  }
  if (normalizedPhone === BOOTSTRAP_ADMIN_PHONE_DIGITS) {
    throw new Error(
      `O número ${BOOTSTRAP_ADMIN_PHONE} já é reservado ao Administrador principal.`
    );
  }
  const cleanPhone = clampStr(formatPhone(normalizedPhone), BLUEPRINT_LIMITS.phoneMax);

  const rawCpfDigits = cpf.replace(/\D/g, '');
  if (rawCpfDigits.length > 0 && rawCpfDigits.length !== 11) {
    throw new Error('Informe um CPF válido com 11 dígitos ou deixe em branco.');
  }
  const cleanCpf = rawCpfDigits.length === 11
    ? clampStr(formatCPF(rawCpfDigits), BLUEPRINT_LIMITS.cpfMax)
    : '';

  const cleanAddress = clampStr(address, BLUEPRINT_LIMITS.addressMax);
  const trimmedPassword = accessPassword.trim();
  if (trimmedPassword.length > 0 && trimmedPassword.length < 4) {
    throw new Error('A senha manual de acesso deve ter pelo menos 4 caracteres.');
  }

  let passwordFields: { accessPasswordHash: string; accessPasswordSalt: string } | null = null;
  if (trimmedPassword.length >= 4) {
    const accessPasswordSalt = generateAdminPinSalt();
    const accessPasswordHash = await hashAdminPin(trimmedPassword, accessPasswordSalt);
    passwordFields = { accessPasswordHash, accessPasswordSalt };
  }

  const phoneHash = await hashPhone(normalizedPhone);
  const prefix =
    role === 'admin'
      ? 'adm'
      : role === 'motoboy'
      ? 'moto'
      : role === 'balcao'
      ? 'balc'
      : 'cust';
  const newUid = createSafeId(prefix);

  try {
    const existingPhoneSnap = await getDoc(doc(db, 'phoneLookups', phoneHash));
    if (existingPhoneSnap.exists()) {
      const lookupData = existingPhoneSnap.data() as { userId?: string };
      if (lookupData.userId) {
        const linkedUserSnap = await getDoc(doc(db, 'users', lookupData.userId));
        if (linkedUserSnap.exists()) {
          throw new Error('Este número de celular já está cadastrado em outra conta.');
        }
      }
    }

    const userRef = doc(db, 'users', newUid);
    try {
      await setDoc(userRef, {
        uid: newUid,
        displayName,
        role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      await setDoc(userRef, {
        uid: newUid,
        displayName,
        role: 'cliente',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (role !== 'cliente') {
        await updateDoc(userRef, {
          role,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const initialSavedAddresses = cleanAddress
      ? [{ id: createSafeId('addr'), label: 'Principal', address: cleanAddress }]
      : [];

    const privatePayload: Record<string, unknown> = {
      uid: newUid,
      fullName: cleanName,
      cpf: cleanCpf,
      email: '',
      phone: cleanPhone,
      address: cleanAddress,
      savedAddresses: initialSavedAddresses,
      ...(passwordFields || {}),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'users', newUid, 'private', 'info'), privatePayload);

    await setDoc(doc(db, 'phoneLookups', phoneHash), {
      id: phoneHash,
      userId: newUid,
      displayName,
      createdAt: serverTimestamp(),
    });

    if (role === 'admin') {
      try {
        await setDoc(doc(db, 'admins', newUid), {
          uid: newUid,
          grantedBy: adminUid,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Ignore if caller uses manual admin session without marker privilege
      }
    }

    return {
      uid: newUid,
      privateInfo: {
        uid: newUid,
        fullName: cleanName,
        cpf: cleanCpf,
        email: '',
        phone: cleanPhone,
        address: cleanAddress,
        savedAddresses: initialSavedAddresses,
        ...(passwordFields || {}),
      },
    };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('cadastrado em outra conta') ||
        err.message.includes('reservado ao Administrador') ||
        err.message.includes('celular válido') ||
        err.message.includes('CPF válido') ||
        err.message.includes('senha manual') ||
        err.message.includes('nome completo'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, `users/${newUid}`);
  }
}

export async function deleteUserAccount(params: {
  uid: string;
  email?: string;
  phone?: string;
  adminUid: string;
}): Promise<void> {
  const { uid, email, phone, adminUid } = params;
  const normalizedParamEmail = (email || '').trim().toLowerCase();
  const normalizedParamPhone = normalizePhoneDigits(phone || '');
  if (
    uid === adminUid ||
    normalizedParamEmail === BOOTSTRAP_ADMIN_EMAIL ||
    normalizedParamPhone === BOOTSTRAP_ADMIN_PHONE_DIGITS
  ) {
    throw new Error('Não é possível excluir a conta do administrador principal em uso.');
  }

  try {
    const infoRef = doc(db, 'users', uid, 'private', 'info');
    let storedEmail = '';
    let storedPhone = '';
    try {
      const infoSnap = await getDoc(infoRef);
      if (infoSnap.exists()) {
        const data = infoSnap.data() as UserPrivateInfo;
        storedEmail = (data.email || '').trim().toLowerCase();
        storedPhone = normalizePhoneDigits(data.phone || '');
        if (
          storedEmail === BOOTSTRAP_ADMIN_EMAIL ||
          storedPhone === BOOTSTRAP_ADMIN_PHONE_DIGITS
        ) {
          throw new Error('Não é possível excluir a conta do administrador principal.');
        }
        await deleteDoc(infoRef);
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('administrador principal')) {
        throw err;
      }
      // Ignore if private info doc is absent
    }

    const candidateEmails = Array.from(
      new Set([normalizedParamEmail, storedEmail].filter((e) => e.length > 0))
    );
    for (const candidate of candidateEmails) {
      try {
        const emailHash = await hashEmail(candidate);
        const lookupRef = doc(db, 'emailLookups', emailHash);
        const lookupSnap = await getDoc(lookupRef);
        if (lookupSnap.exists()) {
          const lookupData = lookupSnap.data() as { userId?: string };
          if (!lookupData.userId || lookupData.userId === uid) {
            await deleteDoc(lookupRef);
          }
        }
      } catch {
        // Ignore missing lookup index
      }
    }

    const candidatePhones = Array.from(
      new Set([normalizedParamPhone, storedPhone].filter((p) => p.length >= 8))
    );
    for (const candidate of candidatePhones) {
      try {
        const phoneHash = await hashPhone(candidate);
        const lookupRef = doc(db, 'phoneLookups', phoneHash);
        const lookupSnap = await getDoc(lookupRef);
        if (lookupSnap.exists()) {
          const lookupData = lookupSnap.data() as { userId?: string };
          if (!lookupData.userId || lookupData.userId === uid) {
            await deleteDoc(lookupRef);
          }
        }
      } catch {
        // Ignore missing phone lookup index
      }
    }

    try {
      await deleteDoc(doc(db, 'admins', uid));
    } catch {
      // Ignore if admin marker doc does not exist
    }
    await removeLinkedAdminMarkers(uid, adminUid);
    await removeLinkedStaffMarkers(uid);

    await deleteDoc(doc(db, 'users', uid));
  } catch (err) {
    if (err instanceof Error && err.message.includes('administrador principal')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
  }
}

async function deleteDocRefsInChunks(refs: DocumentReference[]): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < refs.length; i += 400) {
    const chunk = refs.slice(i, i + 400);
    const batch = writeBatch(db);
    chunk.forEach((ref) => batch.delete(ref));
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}

export async function clearTodayOrders(params: {
  cutoffMs: number;
  restoreStock?: boolean;
  actorUid: string;
  actorName: string;
}): Promise<{ deletedOrders: number; restoredItems: number }> {
  const { cutoffMs, restoreStock = true, actorUid, actorName } = params;
  const cleanActorName = clampStr(actorName, 120) || 'Administrador';
  const cleanActorUid = clampStr(actorUid, BLUEPRINT_LIMITS.idMax) || 'admin';

  try {
    const ordersSnap = await getDocs(query(collection(db, 'orders'), where('orderNumber', '>=', 1)));
    const todayDocs = ordersSnap.docs.filter((d) =>
      isWithinOperationalDay((d.data() as Order).createdAt, cutoffMs)
    );

    if (todayDocs.length === 0) {
      return { deletedOrders: 0, restoredItems: 0 };
    }

    let restoredItems = 0;
    if (restoreStock) {
      const restorations: Record<string, { unit: MeasureUnit; amount: number }[]> = {};
      const pushRestore = (invId: string, unit: MeasureUnit, amount: number) => {
        if (!invId || amount <= 0) return;
        if (!restorations[invId]) restorations[invId] = [];
        restorations[invId].push({ unit, amount });
      };

      for (const d of todayDocs) {
        const order = d.data() as Order;
        if (order.status === 'cancelado') continue;
        if (order.stockDeducted) {
          for (const item of order.items) {
            for (const ing of item.recipeSnapshot) {
              if (item.removedIngredients.includes(ing.name)) continue;
              pushRestore(ing.inventoryItemId, ing.unit, ing.amount * item.quantity);
            }
            for (const ext of item.addedExtras) {
              pushRestore(ext.inventoryItemId, ext.unit, ext.amount * item.quantity);
            }
          }
        } else if (order.hasSoda && order.sodaStockDeducted) {
          for (const item of order.items) {
            if (!item.isSoda) continue;
            for (const ing of item.recipeSnapshot) {
              pushRestore(ing.inventoryItemId, ing.unit, ing.amount * item.quantity);
            }
          }
        }
      }

      const invIds = Object.keys(restorations);
      if (invIds.length > 0) {
        await runTransaction(db, async (tx) => {
          const invReads = await Promise.all(
            invIds.map(async (invId) => ({
              invId,
              ref: doc(db, 'inventory', invId),
              snap: await tx.get(doc(db, 'inventory', invId)),
            }))
          );

          for (const entry of invReads) {
            if (!entry.snap.exists()) continue;
            const inv = entry.snap.data() as InventoryItem;
            const totalToRestore = restorations[entry.invId].reduce(
              (sum, r) => sum + getInventoryDeductionAmount(r.amount, r.unit, inv.unit),
              0
            );
            const prevQty = clampStockQuantity(inv.quantity);
            const nextQty = clampStockQuantity(prevQty + totalToRestore);
            if (Math.abs(nextQty - prevQty) >= 0.0001) {
              tx.update(entry.ref, {
                quantity: nextQty,
                updatedAt: serverTimestamp(),
              });
              const mvPayload = buildStockMovementPayload({
                inventoryItemId: inv.id,
                inventoryItemName: inv.name,
                unit: inv.unit,
                movementType: 'ajuste_manual',
                previousQuantity: prevQty,
                newQuantity: nextQty,
                reason: `Estorno · Limpeza de ${todayDocs.length} pedido(s) de hoje`,
                actorUid: cleanActorUid,
                actorName: cleanActorName,
                actorRole: 'admin',
              });
              tx.set(doc(db, 'stockMovements', mvPayload.id as string), mvPayload);
              restoredItems += 1;
            }
          }
        });
      }
    }

    const deletedOrders = await deleteDocRefsInChunks(todayDocs.map((d) => d.ref));

    // Clean order-related notifications from today so alerts stay tidy
    try {
      const notifSnap = await getDocs(
        query(
          collection(db, 'notifications'),
          where('targetRole', 'in', ['all', 'cliente', 'motoboy', 'balcao', 'admin'])
        )
      );
      const todayOrderNotifs = notifSnap.docs
        .filter((d) => {
          const data = d.data() as { type?: string; createdAt?: unknown };
          return (
            (data.type === 'order' || data.type === 'delivery') &&
            isWithinOperationalDay(data.createdAt, cutoffMs)
          );
        })
        .map((d) => d.ref);
      if (todayOrderNotifs.length > 0) {
        await deleteDocRefsInChunks(todayOrderNotifs);
      }
    } catch {
      // Ignore notification cleanup failures
    }

    return { deletedOrders, restoredItems };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'orders/clear_today');
  }
}

export async function clearDatabaseRecords(params: {
  adminUid: string;
  actorName?: string;
  clearOrders: boolean;
  clearRegistrations: boolean;
  restoreStockOnOrders?: boolean;
  keepStaffAccounts?: boolean;
}): Promise<{
  deletedOrders: number;
  deletedUsers: number;
  clearedRecords: number;
  restoredItems: number;
}> {
  const {
    adminUid,
    actorName = 'Administrador',
    clearOrders,
    clearRegistrations,
    restoreStockOnOrders = false,
    keepStaffAccounts = false,
  } = params;

  try {
    let deletedOrders = 0;
    let deletedUsers = 0;
    let clearedRecords = 0;
    let restoredItems = 0;

    if (clearOrders) {
      if (restoreStockOnOrders) {
        const ordersSnap = await getDocs(query(collection(db, 'orders'), where('orderNumber', '>=', 1)));
        const restorations: Record<string, { unit: MeasureUnit; amount: number }[]> = {};
        const pushRestore = (invId: string, unit: MeasureUnit, amount: number) => {
          if (!invId || amount <= 0) return;
          if (!restorations[invId]) restorations[invId] = [];
          restorations[invId].push({ unit, amount });
        };

        for (const d of ordersSnap.docs) {
          const order = d.data() as Order;
          if (order.status === 'cancelado') continue;
          if (order.stockDeducted) {
            for (const item of order.items) {
              for (const ing of item.recipeSnapshot) {
                if (item.removedIngredients.includes(ing.name)) continue;
                pushRestore(ing.inventoryItemId, ing.unit, ing.amount * item.quantity);
              }
              for (const ext of item.addedExtras) {
                pushRestore(ext.inventoryItemId, ext.unit, ext.amount * item.quantity);
              }
            }
          } else if (order.hasSoda && order.sodaStockDeducted) {
            for (const item of order.items) {
              if (!item.isSoda) continue;
              for (const ing of item.recipeSnapshot) {
                pushRestore(ing.inventoryItemId, ing.unit, ing.amount * item.quantity);
              }
            }
          }
        }

        const invIds = Object.keys(restorations);
        if (invIds.length > 0) {
          await runTransaction(db, async (tx) => {
            const invReads = await Promise.all(
              invIds.map(async (invId) => ({
                invId,
                ref: doc(db, 'inventory', invId),
                snap: await tx.get(doc(db, 'inventory', invId)),
              }))
            );

            for (const entry of invReads) {
              if (!entry.snap.exists()) continue;
              const inv = entry.snap.data() as InventoryItem;
              const totalToRestore = restorations[entry.invId].reduce(
                (sum, r) => sum + getInventoryDeductionAmount(r.amount, r.unit, inv.unit),
                0
              );
              const prevQty = clampStockQuantity(inv.quantity);
              const nextQty = clampStockQuantity(prevQty + totalToRestore);
              if (Math.abs(nextQty - prevQty) >= 0.0001) {
                tx.update(entry.ref, {
                  quantity: nextQty,
                  updatedAt: serverTimestamp(),
                });
                restoredItems += 1;
              }
            }
          });
        }
      }

      const operationalQueries = [
        { name: 'orders', q: query(collection(db, 'orders'), where('orderNumber', '>=', 1)) },
        { name: 'reviews', q: query(collection(db, 'reviews'), where('rating', '>=', 1)) },
        {
          name: 'messages',
          q: query(collection(db, 'messages'), where('channel', 'in', ['admin_cliente', 'admin_motoboy'])),
        },
        {
          name: 'notifications',
          q: query(
            collection(db, 'notifications'),
            where('targetRole', 'in', ['all', 'cliente', 'motoboy', 'balcao', 'admin'])
          ),
        },
        { name: 'motoboyExpenses', q: query(collection(db, 'motoboyExpenses'), where('amount', '>', 0)) },
        { name: 'cashClosings', q: query(collection(db, 'cashClosings'), where('totalOrdersCount', '>=', 0)) },
        { name: 'purchaseEntries', q: query(collection(db, 'purchaseEntries'), where('quantityAdded', '>', 0)) },
        {
          name: 'stockMovements',
          q: query(
            collection(db, 'stockMovements'),
            where('movementType', 'in', ['entrada_compra', 'baixa_pedido', 'ajuste_manual', 'perda_quebra'])
          ),
        },
      ] as const;

      for (const entry of operationalQueries) {
        const snap = await getDocs(entry.q);
        if (!snap.empty) {
          const count = await deleteDocRefsInChunks(snap.docs.map((d) => d.ref));
          clearedRecords += count;
          if (entry.name === 'orders') {
            deletedOrders = count;
          }
        }
      }
    }

    if (clearRegistrations) {
      const usersSnap = await getDocs(
        query(collection(db, 'users'), where('role', 'in', ['cliente', 'motoboy', 'balcao', 'admin']))
      );
      const privateAndLookupRefs: DocumentReference[] = [];
      const userDocRefs: DocumentReference[] = [];
      const keptUids = new Set<string>();
      const currentAuthUid = auth.currentUser?.uid || '';

      for (const uDoc of usersSnap.docs) {
        const uProfile = uDoc.data() as UserProfile;
        const infoRef = doc(db, 'users', uProfile.uid, 'private', 'info');
        let infoData: Partial<UserPrivateInfo> | null = null;
        try {
          const infoSnap = await getDoc(infoRef);
          if (infoSnap.exists()) {
            infoData = infoSnap.data() as UserPrivateInfo;
          }
        } catch {
          // Ignore missing private info
        }

        const emailLower = (infoData?.email || '').trim().toLowerCase();
        const phoneDigits = normalizePhoneDigits(infoData?.phone || '');
        const isPrimaryAdmin =
          uProfile.uid === adminUid ||
          uProfile.uid === currentAuthUid ||
          emailLower === BOOTSTRAP_ADMIN_EMAIL ||
          phoneDigits === BOOTSTRAP_ADMIN_PHONE_DIGITS;

        const shouldKeep =
          isPrimaryAdmin ||
          (keepStaffAccounts &&
            (uProfile.role === 'motoboy' ||
              uProfile.role === 'balcao' ||
              uProfile.role === 'admin'));

        if (shouldKeep) {
          keptUids.add(uProfile.uid);
          continue;
        }

        if (emailLower) {
          try {
            const emailHash = await hashEmail(emailLower);
            const lookupRef = doc(db, 'emailLookups', emailHash);
            const lookupSnap = await getDoc(lookupRef);
            if (lookupSnap.exists()) {
              privateAndLookupRefs.push(lookupRef);
            }
          } catch {
            // Ignore lookup error
          }
        }

        if (phoneDigits.length >= 8) {
          try {
            const phoneHash = await hashPhone(phoneDigits);
            const phoneLookupRef = doc(db, 'phoneLookups', phoneHash);
            const phoneLookupSnap = await getDoc(phoneLookupRef);
            if (phoneLookupSnap.exists()) {
              privateAndLookupRefs.push(phoneLookupRef);
            }
          } catch {
            // Ignore phone lookup error
          }
        }

        if (infoData) {
          privateAndLookupRefs.push(infoRef);
        }

        if (uProfile.uid !== adminUid && uProfile.uid !== currentAuthUid) {
          try {
            const adminMarkerRef = doc(db, 'admins', uProfile.uid);
            const adminMarkerSnap = await getDoc(adminMarkerRef);
            if (adminMarkerSnap.exists()) {
              privateAndLookupRefs.push(adminMarkerRef);
            }
          } catch {
            // Ignore missing marker
          }
          await removeLinkedAdminMarkers(uProfile.uid, currentAuthUid || adminUid);
        }
        await removeLinkedStaffMarkers(uProfile.uid);

        userDocRefs.push(uDoc.ref);
        deletedUsers += 1;
      }

      try {
        const staffLinksSnap = await getDocs(collection(db, 'staffLinks'));
        for (const sDoc of staffLinksSnap.docs) {
          const data = sDoc.data() as { grantedBy?: string };
          if (!data.grantedBy || !keptUids.has(data.grantedBy)) {
            privateAndLookupRefs.push(sDoc.ref);
          }
        }
      } catch {
        // Ignore staffLinks sweep failure
      }

      try {
        const adminsSnap = await getDocs(collection(db, 'admins'));
        for (const aDoc of adminsSnap.docs) {
          const data = aDoc.data() as { uid?: string; grantedBy?: string };
          if (
            aDoc.id !== currentAuthUid &&
            aDoc.id !== adminUid &&
            !keptUids.has(aDoc.id) &&
            (!data.grantedBy || !keptUids.has(data.grantedBy))
          ) {
            privateAndLookupRefs.push(aDoc.ref);
          }
        }
      } catch {
        // Ignore admins sweep failure
      }

      if (privateAndLookupRefs.length > 0) {
        const dedupedRefs = Array.from(
          new Map(privateAndLookupRefs.map((r) => [r.path, r])).values()
        );
        await deleteDocRefsInChunks(dedupedRefs);
      }

      if (userDocRefs.length > 0) {
        await deleteDocRefsInChunks(userDocRefs);
      }

      if (!clearOrders) {
        // Also clear chat messages & notifications tied to deleted users if only registrations were cleared
        const notifMsgQueries = [
          query(collection(db, 'messages'), where('channel', 'in', ['admin_cliente', 'admin_motoboy'])),
          query(
            collection(db, 'notifications'),
            where('targetRole', 'in', ['all', 'cliente', 'motoboy', 'balcao', 'admin'])
          ),
        ];
        for (const q of notifMsgQueries) {
          const snap = await getDocs(q);
          if (!snap.empty) {
            const count = await deleteDocRefsInChunks(snap.docs.map((d) => d.ref));
            clearedRecords += count;
          }
        }
      }
    }

    void actorName;
    return {
      deletedOrders,
      deletedUsers,
      clearedRecords,
      restoredItems,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'clear_database_records');
  }
}

export async function resetOrdersAndPersonalData(adminUid: string): Promise<{
  deletedOrders: number;
  deletedUsers: number;
  clearedRecords: number;
}> {
  try {
    const result = await clearDatabaseRecords({
      adminUid,
      clearOrders: true,
      clearRegistrations: true,
      restoreStockOnOrders: false,
      keepStaffAccounts: false,
    });

    const infoRef = doc(db, 'users', adminUid, 'private', 'info');
    try {
      const infoSnap = await getDoc(infoRef);
      if (infoSnap.exists()) {
        const infoData = infoSnap.data() as Partial<UserPrivateInfo>;
        const phoneDigits = normalizePhoneDigits(infoData.phone || '');
        const keepAdminPhone = phoneDigits === BOOTSTRAP_ADMIN_PHONE_DIGITS;
        await updateDoc(infoRef, {
          cpf: '',
          phone: keepAdminPhone ? BOOTSTRAP_ADMIN_PHONE : '',
          address: '',
          updatedAt: serverTimestamp(),
        });
        if (!keepAdminPhone && phoneDigits.length >= 8) {
          const pHash = await hashPhone(phoneDigits);
          const pRef = doc(db, 'phoneLookups', pHash);
          const pSnap = await getDoc(pRef);
          if (pSnap.exists()) {
            await deleteDoc(pRef);
          }
        }
      }
    } catch {
      // Ignore admin private info cleanup error
    }

    return {
      deletedOrders: result.deletedOrders,
      deletedUsers: result.deletedUsers,
      clearedRecords: result.clearedRecords,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'reset_orders_and_personal_data');
  }
}

export async function cleanLegacyOwnerDataIfNeeded(adminUid: string): Promise<boolean> {
  try {
    const finRef = doc(db, 'settings', 'finance');
    const finSnap = await getDoc(finRef);
    if (!finSnap.exists()) return false;

    const data = finSnap.data() as FinanceSettings;
    const isLegacyPix =
      data.pixKey === BOOTSTRAP_ADMIN_EMAIL &&
      data.pixMerchantName === 'RAFINHA LANCHES' &&
      data.pixMerchantCity === 'SAO PAULO';
    const isLegacyAddress =
      (data.storeAddress || '').trim().toLowerCase() ===
      'avendia santos dumont sao luiz 2517 criciuma';

    if (!isLegacyPix && !isLegacyAddress) {
      return false;
    }

    await saveFinanceSettings({
      fixedExpenses: [],
      estimatedMonthlyOrders: data.estimatedMonthlyOrders || 420,
      deliveryFee: typeof data.deliveryFee === 'number' ? data.deliveryFee : 6.0,
      storeOpen: data.storeOpen !== false,
      autoScheduleEnabled: Boolean(data.autoScheduleEnabled),
      openingHours: normalizeOpeningHours(data.openingHours),
      closedMessage: '',
      pixKey: '',
      pixMerchantName: '',
      pixMerchantCity: '',
      deliveryFeeMode: data.deliveryFeeMode || 'fixed',
      neighborhoodFees: INITIAL_FINANCE_SETTINGS.neighborhoodFees || [],
      storeAddress: '',
      distanceBaseFee: data.distanceBaseFee ?? 5.0,
      distanceBaseKm: data.distanceBaseKm ?? 2,
      distanceFeePerKm: data.distanceFeePerKm ?? 2.0,
      maxDeliveryRadiusKm: data.maxDeliveryRadiusKm ?? 15,
    });

    await resetOrdersAndPersonalData(adminUid);
    return true;
  } catch {
    return false;
  }
}

export async function removeLegacyAdminAccounts(activeAdminUid: string): Promise<number> {
  try {
    const legacySet = new Set<string>(LEGACY_REMOVED_ADMIN_EMAILS.map((e) => e.toLowerCase()));
    const refsToDelete: DocumentReference[] = [];
    let removedCount = 0;

    const usersSnap = await getDocs(
      query(collection(db, 'users'), where('role', 'in', ['cliente', 'motoboy', 'balcao', 'admin']))
    );
    for (const uDoc of usersSnap.docs) {
      const uProfile = uDoc.data() as UserProfile;
      if (uProfile.uid === activeAdminUid) continue;

      const infoRef = doc(db, 'users', uProfile.uid, 'private', 'info');
      let emailLower = '';
      try {
        const infoSnap = await getDoc(infoRef);
        if (infoSnap.exists()) {
          const infoData = infoSnap.data() as Partial<UserPrivateInfo>;
          emailLower = (infoData.email || '').trim().toLowerCase();
          if (legacySet.has(emailLower)) {
            refsToDelete.push(infoRef);
          }
        }
      } catch {
        // Ignore missing private info
      }

      if (legacySet.has(emailLower)) {
        try {
          const emailHash = await hashEmail(emailLower);
          const lookupRef = doc(db, 'emailLookups', emailHash);
          const lookupSnap = await getDoc(lookupRef);
          if (lookupSnap.exists()) {
            refsToDelete.push(lookupRef);
          }
        } catch {
          // Ignore lookup error
        }

        try {
          const adminMarkerRef = doc(db, 'admins', uProfile.uid);
          const adminMarkerSnap = await getDoc(adminMarkerRef);
          if (adminMarkerSnap.exists()) {
            refsToDelete.push(adminMarkerRef);
          }
        } catch {
          // Ignore missing marker
        }

        refsToDelete.push(uDoc.ref);
        removedCount += 1;
      }
    }

    for (const legacyEmail of legacySet) {
      try {
        const emailHash = await hashEmail(legacyEmail);
        const lookupRef = doc(db, 'emailLookups', emailHash);
        const lookupSnap = await getDoc(lookupRef);
        if (lookupSnap.exists()) {
          const lookupUserId = (lookupSnap.data() as { userId?: string }).userId;
          refsToDelete.push(lookupRef);
          if (lookupUserId && lookupUserId !== activeAdminUid) {
            refsToDelete.push(doc(db, 'admins', lookupUserId));
            refsToDelete.push(doc(db, 'users', lookupUserId, 'private', 'info'));
            refsToDelete.push(doc(db, 'users', lookupUserId));
          }
        }
      } catch {
        // Ignore lookup cleanup error
      }
    }

    if (refsToDelete.length > 0) {
      await deleteDocRefsInChunks(refsToDelete);
    }

    return removedCount;
  } catch {
    return 0;
  }
}

function generateAdminPinSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashAdminPin(password: string, salt: string): Promise<string> {
  const payload = new TextEncoder().encode(`${salt}:${password.trim()}`);
  const digest = await crypto.subtle.digest('SHA-256', payload);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function saveAdminTabPassword(params: {
  newPassword: string;
  actorUid: string;
}): Promise<AdminSecurityConfig> {
  const cleanPwd = params.newPassword.trim();
  if (cleanPwd.length < 4) {
    throw new Error('A senha administrativa deve ter pelo menos 4 caracteres.');
  }
  const pinSalt = generateAdminPinSalt();
  const pinHash = await hashAdminPin(cleanPwd, pinSalt);
  const actorUid = clampStr(params.actorUid, BLUEPRINT_LIMITS.idMax) || 'admin';
  const payload = {
    id: 'security',
    pinHash,
    pinSalt,
    updatedByUid: actorUid,
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'adminConfig', 'security'), payload);
    return {
      id: 'security',
      pinHash,
      pinSalt,
      updatedByUid: actorUid,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'adminConfig/security');
  }
}

export async function verifyAdminTabPassword(
  password: string,
  config: AdminSecurityConfig
): Promise<boolean> {
  const cleanPwd = password.trim();
  if (!cleanPwd || !config.pinHash || !config.pinSalt) return false;
  const computed = await hashAdminPin(cleanPwd, config.pinSalt);
  return computed === config.pinHash;
}

export async function submitOrderReview(params: {
  order: Order;
  customerId: string;
  customerName: string;
  rating: number;
  comment: string;
}): Promise<void> {
  const { order, customerId, customerName, rating, comment } = params;
  const safeRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
  const safeComment = clampStr(comment, 400);
  const safeName = clampStr(customerName, 120) || 'Cliente';
  const itemNames = (order.items || [])
    .slice(0, 20)
    .map((it) => clampStr(it.name, 80) || 'Lanche');

  const reviewRef = doc(db, 'reviews', order.id);
  try {
    const existingSnap = await getDoc(reviewRef);
    if (existingSnap.exists()) {
      await updateDoc(reviewRef, {
        rating: safeRating,
        comment: safeComment,
        updatedAt: serverTimestamp(),
      });
    } else {
      const reviewPayload: Omit<OrderReview, 'createdAt' | 'updatedAt'> = {
        id: order.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerId: clampStr(customerId, BLUEPRINT_LIMITS.idMax),
        customerName: safeName,
        rating: safeRating,
        comment: safeComment,
        itemNames,
      };
      await setDoc(reviewRef, {
        ...reviewPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      try {
        await createNotification({
          targetRole: 'admin',
          title: `Nova Avaliação (${safeRating}★) · Pedido #${order.orderNumber}`,
          body: safeComment
            ? `${safeName}: "${clampStr(safeComment, 110)}"`
            : `${safeName} avaliou o pedido #${order.orderNumber} com ${safeRating} estrela(s).`,
          type: 'order',
        });
      } catch {
        // Ignore notification error if review succeeded
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `reviews/${order.id}`);
  }
}

export async function deleteOrderReview(reviewId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'reviews', reviewId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `reviews/${reviewId}`);
  }
}

export async function purgeUnregisteredCashData(
  registeredUserIds: string[]
): Promise<{ deletedOrders: number; deletedExpenses: number }> {
  const registeredSet = new Set(registeredUserIds);
  try {
    const [ordersSnap, expensesSnap] = await Promise.all([
      getDocs(query(collection(db, 'orders'), where('orderNumber', '>=', 1))),
      getDocs(query(collection(db, 'motoboyExpenses'), where('amount', '>', 0))),
    ]);

    const orphanOrderRefs = ordersSnap.docs
      .filter((d) => {
        const o = d.data() as Order;
        return (
          !o.cashClosingId &&
          o.fulfillmentType !== 'balcao' &&
          Boolean(o.motoboyId && o.motoboyId.trim()) &&
          !registeredSet.has(o.motoboyId as string)
        );
      })
      .map((d) => d.ref);

    const orphanExpenseRefs = expensesSnap.docs
      .filter((d) => {
        const e = d.data() as MotoboyExpense;
        return (
          !e.cashClosingId &&
          Boolean(e.motoboyId && e.motoboyId.trim()) &&
          !registeredSet.has(e.motoboyId)
        );
      })
      .map((d) => d.ref);

    const deletedOrders =
      orphanOrderRefs.length > 0 ? await deleteDocRefsInChunks(orphanOrderRefs) : 0;
    const deletedExpenses =
      orphanExpenseRefs.length > 0 ? await deleteDocRefsInChunks(orphanExpenseRefs) : 0;

    return { deletedOrders, deletedExpenses };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'orders/purge_unregistered');
  }
}


