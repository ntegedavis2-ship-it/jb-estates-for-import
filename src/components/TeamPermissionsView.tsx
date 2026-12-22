import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useVismaData } from '../context/VismaDataContext';
import {
  decryptVaultCredential,
  decryptVaultPayload,
  encryptVaultCredential,
  encryptVaultPayload,
  VAULT_VERIFIER_PLAINTEXT,
  VaultCredentialPayload,
} from '../lib/vaultCrypto';
import {
  approveAccessRequest,
  createStaffAccountByAdmin,
  createStaffInvite,
  createVaultMeta,
  declineAccessRequest,
  deleteStaffInvite,
  deleteStaffMember,
  deleteVaultEntry,
  loadOwnerStaffVault,
  resetOwnerStaffVault,
  saveVaultCredential,
  StaffVaultDoc,
  updateMyDisplayName,
  updateStaffMember,
} from '../lib/vismaService';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  getPermissionsForRole,
  getRoleLabel,
  StaffMember,
  StaffRole,
  STARTER_PROPERTIES,
} from '../types/visma';
import { ModalSheet } from './ModalSheet';

type SelectableRole = 'staff' | 'manager' | 'admin';

const ROLE_OPTIONS: { id: SelectableRole; label: string; hint: string }[] = [
  {
    id: 'staff',
    label: 'Staff',
    hint: 'Today & Week views · Bookings, Money & Expenses, Guests & Contacts (Reports & Backups hidden).',
  },
  {
    id: 'manager',
    label: 'Manager',
    hint: 'Sees everything including Money, Reports & Flags, but cannot clear flags or deletions.',
  },
  {
    id: 'admin',
    label: 'Admin',
    hint: 'Full operational access including clearing edits, flags, double entries, deletions & backups.',
  },
];

function normalizeRole(role?: StaffRole | null): SelectableRole {
  if (role === 'admin') return 'admin';
  if (role === 'manager') return 'manager';
  return 'staff';
}

function getRoleHint(role: SelectableRole): string {
  return ROLE_OPTIONS.find((r) => r.id === role)?.hint || ROLE_OPTIONS[0].hint;
}

interface PendingVaultSave {
  staffUid: string;
  username: string;
  password: string;
}

export function TeamPermissionsView() {
  const { user } = useAuth();
  const { properties, activePropertyId, staffMembers, staffInvites, accessRequests } = useVismaData();

  const propertyOptions = useMemo(() => {
    if (properties.length > 0) {
      return properties.map((p) => ({ id: p.id, name: p.name }));
    }
    return STARTER_PROPERTIES.map((p) => ({ id: p.id, name: p.name }));
  }, [properties]);

  const propertyNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of propertyOptions) map.set(p.id, p.name);
    return map;
  }, [propertyOptions]);

  const defaultAssignedPropertyIds = useMemo(
    () => (activePropertyId ? [activePropertyId] : propertyOptions[0] ? [propertyOptions[0].id] : []),
    [activePropertyId, propertyOptions],
  );

  const selectSinglePropertyId = (id: string): string[] => (id ? [id] : []);

  const formatPropertySummary = (
    role: StaffRole | undefined,
    assignedIds: string[] | undefined,
    isBootstrap = false,
  ): { text: string; unassigned: boolean } => {
    if (isBootstrap || normalizeRole(role) === 'admin') {
      return { text: 'All properties', unassigned: false };
    }
    const firstId = (assignedIds || []).find((id) => Boolean(id));
    if (!firstId) {
      return { text: 'No property assigned', unassigned: true };
    }
    return { text: propertyNameById.get(firstId) || firstId, unassigned: false };
  };

  const isOwnerAccount = Boolean(
    user?.uid &&
      user.emailVerified &&
      (user.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL,
  );

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);

  const [newAccount, setNewAccount] = useState<{
    displayName: string;
    username: string;
    password: string;
    role: SelectableRole;
    propertyIds: string[];
  }>({
    displayName: '',
    username: '',
    password: '',
    role: 'staff',
    propertyIds: [],
  });
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdBanner, setCreatedBanner] = useState<{
    uid: string;
    displayName: string;
    username: string;
    password: string;
    savedToVault: boolean;
  } | null>(null);
  const [copiedBanner, setCopiedBanner] = useState(false);
  // Keep passwords from logins created during this session strictly in memory (never in localStorage)
  const [sessionPasswords, setSessionPasswords] = useState<Record<string, string>>({});
  const [revealedPasswordUid, setRevealedPasswordUid] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [replacingMember, setReplacingMember] = useState<StaffMember | null>(null);

  // Owner-only Encrypted Admin Login Vault state (passcode & decrypted passwords stay in React memory only)
  const [vaultDocs, setVaultDocs] = useState<StaffVaultDoc[]>([]);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultPasscode, setVaultPasscode] = useState<string | null>(null);
  const [decryptedVault, setDecryptedVault] = useState<Record<string, VaultCredentialPayload>>({});
  const [vaultModalMode, setVaultModalMode] = useState<'setup' | 'unlock' | null>(null);
  const [vaultInputPasscode, setVaultInputPasscode] = useState('');
  const [vaultConfirmPasscode, setVaultConfirmPasscode] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [confirmResetVault, setConfirmResetVault] = useState(false);
  const [pendingVaultSave, setPendingVaultSave] = useState<PendingVaultSave | null>(null);
  const [reopenMemberUid, setReopenMemberUid] = useState<string | null>(null);

  // Save an existing known password for an older pre-vault account
  const [manualPasswordOpen, setManualPasswordOpen] = useState(false);
  const [manualPasswordInput, setManualPasswordInput] = useState('');
  const [savingManualPassword, setSavingManualPassword] = useState(false);

  const [inviteForm, setInviteForm] = useState<{
    displayName: string;
    email: string;
    role: SelectableRole;
    propertyIds: string[];
  }>({
    displayName: '',
    email: '',
    role: 'staff',
    propertyIds: [],
  });
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [savingInvite, setSavingInvite] = useState(false);
  const [requestRoles, setRequestRoles] = useState<Record<string, SelectableRole>>({});
  const [requestPropertyIds, setRequestPropertyIds] = useState<Record<string, string[]>>({});
  const [savingRoleUid, setSavingRoleUid] = useState<string | null>(null);
  const [roleSavedUid, setRoleSavedUid] = useState<string | null>(null);
  const [savingPropsUid, setSavingPropsUid] = useState<string | null>(null);
  const [propsSavedUid, setPropsSavedUid] = useState<string | null>(null);

  const [selectedMemberUid, setSelectedMemberUid] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [editingNameValue, setEditingNameValue] = useState('');
  const [savingName, setSavingName] = useState(false);

  // Load owner-only encrypted vault documents when signed in as the verified owner
  useEffect(() => {
    let cancelled = false;
    if (!isOwnerAccount || !user?.uid) {
      setVaultDocs([]);
      setVaultPasscode(null);
      setDecryptedVault({});
      setRevealedPasswordUid(null);
      return;
    }

    setVaultLoading(true);
    loadOwnerStaffVault(user.uid)
      .then((docs) => {
        if (!cancelled) {
          setVaultDocs(docs);
        }
      })
      .catch(() => {
        // Non-blocking: vault stays unavailable if rules are not yet deployed or network fails
      })
      .finally(() => {
        if (!cancelled) {
          setVaultLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOwnerAccount, user?.uid]);

  const vaultMetaDoc = useMemo(
    () => vaultDocs.find((d) => d.kind === 'meta' && d.entryId === 'vault_meta') || null,
    [vaultDocs],
  );

  const vaultCredDocsByStaffUid = useMemo(() => {
    const map: Record<string, StaffVaultDoc> = {};
    for (const d of vaultDocs) {
      if (d.kind === 'credential' && d.staffUid) {
        map[d.staffUid] = d;
      }
    }
    return map;
  }, [vaultDocs]);

  const savedVaultCount = useMemo(
    () => Object.keys(vaultCredDocsByStaffUid).length,
    [vaultCredDocsByStaffUid],
  );

  const selectedMember = useMemo(
    () =>
      selectedMemberUid
        ? staffMembers.find((m) => m.uid === selectedMemberUid) || null
        : null,
    [selectedMemberUid, staffMembers],
  );

  const pendingRequests = useMemo(
    () => accessRequests.filter((r) => r.status === 'pending'),
    [accessRequests],
  );
  const pendingInvites = useMemo(
    () => staffInvites.filter((i) => i.status === 'pending'),
    [staffInvites],
  );
  const sortedStaff = useMemo(
    () => [...staffMembers].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [staffMembers],
  );

  const persistCredentialToVault = async (
    staffUid: string,
    username: string,
    password: string,
    activePasscode: string,
    existingDocs?: Record<string, StaffVaultDoc>,
  ) => {
    if (!isOwnerAccount || !user?.uid) return false;
    const encrypted = await encryptVaultCredential({ username, password }, activePasscode);
    const lookup = existingDocs || vaultCredDocsByStaffUid;
    const existsAlready = Boolean(lookup[staffUid]);
    await saveVaultCredential(user.uid, staffUid, encrypted, existsAlready);

    const nextDoc: StaffVaultDoc = {
      id: staffUid,
      entryId: staffUid,
      kind: 'credential',
      ownerUid: user.uid,
      staffUid,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      salt: encrypted.salt,
      version: 1,
    };
    setVaultDocs((prev) => {
      const withoutOld = prev.filter((d) => d.entryId !== staffUid);
      return [...withoutOld, nextDoc];
    });
    setDecryptedVault((prev) => ({
      ...prev,
      [staffUid]: { username, password },
    }));
    return true;
  };

  const lockVault = () => {
    setVaultPasscode(null);
    setDecryptedVault({});
    setRevealedPasswordUid(null);
    setManualPasswordOpen(false);
    setManualPasswordInput('');
  };

  const openVaultModal = (
    mode: 'setup' | 'unlock',
    options?: { pendingSave?: PendingVaultSave; returnToMemberUid?: string },
  ) => {
    if (options?.returnToMemberUid) {
      setReopenMemberUid(options.returnToMemberUid);
      setSelectedMemberUid(null);
    } else {
      setReopenMemberUid(null);
    }
    setPendingVaultSave(options?.pendingSave || null);
    setVaultInputPasscode('');
    setVaultConfirmPasscode('');
    setVaultError(null);
    setConfirmResetVault(false);
    setVaultModalMode(mode);
  };

  const handleVaultSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwnerAccount || !user?.uid) return;
    setVaultError(null);

    if (vaultInputPasscode.length < 6) {
      setVaultError('Choose a passcode with at least 6 characters.');
      return;
    }
    if (vaultInputPasscode !== vaultConfirmPasscode) {
      setVaultError('Passcodes do not match. Please enter the same passcode twice.');
      return;
    }

    setVaultBusy(true);
    try {
      const encryptedMeta = await encryptVaultPayload(
        VAULT_VERIFIER_PLAINTEXT,
        vaultInputPasscode,
      );
      await createVaultMeta(user.uid, encryptedMeta);

      const metaDoc: StaffVaultDoc = {
        id: 'vault_meta',
        entryId: 'vault_meta',
        kind: 'meta',
        ownerUid: user.uid,
        staffUid: '',
        ciphertext: encryptedMeta.ciphertext,
        iv: encryptedMeta.iv,
        salt: encryptedMeta.salt,
        version: 1,
      };

      const nextDocs: StaffVaultDoc[] = [metaDoc];
      const nextDecrypted: Record<string, VaultCredentialPayload> = {};

      // Save any pending credential or logins created earlier in this session
      const toSaveMap = new Map<string, PendingVaultSave>();
      if (pendingVaultSave) {
        toSaveMap.set(pendingVaultSave.staffUid, pendingVaultSave);
      }
      for (const m of staffMembers) {
        if (m.username) {
          const pwd = sessionPasswords[m.username.toLowerCase()];
          if (pwd && !toSaveMap.has(m.uid)) {
            toSaveMap.set(m.uid, { staffUid: m.uid, username: m.username, password: pwd });
          }
        }
      }

      for (const item of toSaveMap.values()) {
        const encryptedCred = await encryptVaultCredential(
          { username: item.username, password: item.password },
          vaultInputPasscode,
        );
        await saveVaultCredential(user.uid, item.staffUid, encryptedCred, false);
        nextDocs.push({
          id: item.staffUid,
          entryId: item.staffUid,
          kind: 'credential',
          ownerUid: user.uid,
          staffUid: item.staffUid,
          ciphertext: encryptedCred.ciphertext,
          iv: encryptedCred.iv,
          salt: encryptedCred.salt,
          version: 1,
        });
        nextDecrypted[item.staffUid] = {
          username: item.username,
          password: item.password,
        };
      }

      setVaultDocs(nextDocs);
      setDecryptedVault(nextDecrypted);
      setVaultPasscode(vaultInputPasscode);
      if (createdBanner && toSaveMap.has(createdBanner.uid)) {
        setCreatedBanner((prev) => (prev ? { ...prev, savedToVault: true } : null));
      }
      setPendingVaultSave(null);
      setVaultModalMode(null);
      setVaultInputPasscode('');
      setVaultConfirmPasscode('');
      if (reopenMemberUid) {
        setSelectedMemberUid(reopenMemberUid);
        setReopenMemberUid(null);
      }
    } catch (err) {
      setVaultError(
        err instanceof Error ? err.message : 'Could not set up the Login Vault. Please try again.',
      );
    } finally {
      setVaultBusy(false);
    }
  };

  const handleVaultUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwnerAccount || !user?.uid || !vaultMetaDoc) return;
    setVaultError(null);

    if (!vaultInputPasscode) {
      setVaultError('Enter your vault passcode.');
      return;
    }

    setVaultBusy(true);
    try {
      let verified = false;
      try {
        const plain = await decryptVaultPayload(vaultMetaDoc, vaultInputPasscode);
        verified = plain === VAULT_VERIFIER_PLAINTEXT;
      } catch {
        verified = false;
      }

      if (!verified) {
        setVaultError('Incorrect vault passcode. Please try again.');
        return;
      }

      const credDocs = vaultDocs.filter((d) => d.kind === 'credential' && d.staffUid);
      const decryptedEntries = await Promise.all(
        credDocs.map(async (d) => {
          const payload = await decryptVaultCredential(d, vaultInputPasscode);
          return payload ? ([d.staffUid, payload] as const) : null;
        }),
      );

      const nextDecrypted: Record<string, VaultCredentialPayload> = {};
      for (const entry of decryptedEntries) {
        if (entry) {
          nextDecrypted[entry[0]] = entry[1];
        }
      }

      setDecryptedVault(nextDecrypted);
      setVaultPasscode(vaultInputPasscode);

      if (pendingVaultSave) {
        await persistCredentialToVault(
          pendingVaultSave.staffUid,
          pendingVaultSave.username,
          pendingVaultSave.password,
          vaultInputPasscode,
        );
        if (createdBanner && createdBanner.uid === pendingVaultSave.staffUid) {
          setCreatedBanner((prev) => (prev ? { ...prev, savedToVault: true } : null));
        }
        setPendingVaultSave(null);
      }

      setVaultModalMode(null);
      setVaultInputPasscode('');
      if (reopenMemberUid) {
        setSelectedMemberUid(reopenMemberUid);
        setReopenMemberUid(null);
      }
    } catch (err) {
      setVaultError(
        err instanceof Error ? err.message : 'Could not unlock the Login Vault.',
      );
    } finally {
      setVaultBusy(false);
    }
  };

  const handleResetVault = async () => {
    if (!isOwnerAccount || !user?.uid) return;
    if (!confirmResetVault) {
      setConfirmResetVault(true);
      return;
    }
    setVaultBusy(true);
    setVaultError(null);
    try {
      await resetOwnerStaffVault(user.uid);
      setVaultDocs([]);
      setVaultPasscode(null);
      setDecryptedVault({});
      setRevealedPasswordUid(null);
      setConfirmResetVault(false);
      setVaultInputPasscode('');
      setVaultConfirmPasscode('');
      setVaultModalMode('setup');
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Could not reset vault.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleSaveManualPassword = async (member: StaffMember) => {
    if (!isOwnerAccount || !user?.uid || !vaultPasscode || !member.username) return;
    const pwd = manualPasswordInput.trim();
    if (pwd.length < 6) return;
    setSavingManualPassword(true);
    try {
      await persistCredentialToVault(member.uid, member.username, pwd, vaultPasscode);
      setManualPasswordInput('');
      setManualPasswordOpen(false);
      setRevealedPasswordUid(member.uid);
    } finally {
      setSavingManualPassword(false);
    }
  };

  const handleCreateLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (!newAccount.displayName.trim() || !newAccount.username.trim()) {
      setCreateError('Please enter their full name and sign-in name.');
      return;
    }
    if (newAccount.password.length < 6) {
      setCreateError('Password must be at least 6 characters.');
      return;
    }
    if (newAccount.role !== 'admin' && newAccount.propertyIds.length === 0) {
      setCreateError('Please select the assigned property for this Staff or Manager account.');
      return;
    }

    setCreatingAccount(true);
    try {
      const created = await createStaffAccountByAdmin({
        displayName: newAccount.displayName.trim(),
        username: newAccount.username.trim(),
        password: newAccount.password,
        role: newAccount.role,
        permissions: getPermissionsForRole(newAccount.role),
        propertyIds: newAccount.role === 'admin' ? [] : newAccount.propertyIds.slice(0, 1),
      });
      if (created) {
        setSessionPasswords((prev) => ({
          ...prev,
          [created.username.toLowerCase()]: newAccount.password,
        }));

        let savedToVault = false;
        if (isOwnerAccount && vaultPasscode) {
          try {
            savedToVault = await persistCredentialToVault(
              created.uid,
              created.username,
              newAccount.password,
              vaultPasscode,
            );
          } catch {
            savedToVault = false;
          }
        }

        setCreatedBanner({
          uid: created.uid,
          displayName: newAccount.displayName.trim(),
          username: created.username,
          password: newAccount.password,
          savedToVault,
        });
        if (replacingMember && replacingMember.active) {
          await updateStaffMember(replacingMember.uid, { active: false });
        }
      }
      setReplacingMember(null);
      setCreateModalOpen(false);
      setNewAccount({
        displayName: '',
        username: '',
        password: '',
        role: 'staff',
        propertyIds: defaultAssignedPropertyIds,
      });
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setCreateError('Enable Email/Password sign-in in Firebase Console Authentication first.');
      } else if (code === 'auth/email-already-in-use') {
        setCreateError('That sign-in name is already taken. Try a slightly different name.');
      } else {
        setCreateError(err instanceof Error ? err.message : 'Could not create login.');
      }
    } finally {
      setCreatingAccount(false);
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError(null);
    if (!inviteForm.email.trim() || !inviteForm.displayName.trim()) return;
    if (inviteForm.role !== 'admin' && inviteForm.propertyIds.length === 0) {
      setInviteError('Please select the assigned property for this Staff or Manager invite.');
      return;
    }
    setSavingInvite(true);
    try {
      await createStaffInvite({
        displayName: inviteForm.displayName.trim(),
        email: inviteForm.email.trim().toLowerCase(),
        role: inviteForm.role,
        permissions: getPermissionsForRole(inviteForm.role),
        propertyIds: inviteForm.role === 'admin' ? [] : inviteForm.propertyIds.slice(0, 1),
      });
      setInviteModalOpen(false);
      setInviteForm({
        displayName: '',
        email: '',
        role: 'staff',
        propertyIds: defaultAssignedPropertyIds,
      });
    } finally {
      setSavingInvite(false);
    }
  };

  const handleRoleChange = async (member: StaffMember, nextRole: SelectableRole) => {
    if (normalizeRole(member.role) === nextRole) return;
    setSavingRoleUid(member.uid);
    try {
      const currentAssigned = member.propertyIds || [];
      const nextPropertyIds =
        nextRole === 'admin'
          ? []
          : currentAssigned.length > 0
            ? currentAssigned.slice(0, 1)
            : defaultAssignedPropertyIds;
      await updateStaffMember(member.uid, {
        role: nextRole,
        permissions: getPermissionsForRole(nextRole),
        propertyIds: nextPropertyIds,
      });
      setRoleSavedUid(member.uid);
      setTimeout(() => setRoleSavedUid((cur) => (cur === member.uid ? null : cur)), 1800);
    } finally {
      setSavingRoleUid(null);
    }
  };

  const handleSelectMemberProperty = async (member: StaffMember, propId: string) => {
    if (savingPropsUid === member.uid) return;
    const currentId = (member.propertyIds || [])[0] || '';
    if (currentId === propId && (member.propertyIds || []).length === 1) return;
    const nextIds = selectSinglePropertyId(propId);
    setSavingPropsUid(member.uid);
    try {
      await updateStaffMember(member.uid, { propertyIds: nextIds });
      setPropsSavedUid(member.uid);
      setTimeout(() => setPropsSavedUid((cur) => (cur === member.uid ? null : cur)), 1800);
    } finally {
      setSavingPropsUid(null);
    }
  };

  const toggleActive = async (member: StaffMember) => {
    await updateStaffMember(member.uid, { active: !member.active });
  };

  const openMemberProfile = (member: StaffMember) => {
    setSelectedMemberUid(member.uid);
    setConfirmRemoveId(null);
    setEditingName(false);
    setEditingNameValue(member.displayName);
    setRevealedPasswordUid(null);
    setCopiedField(null);
    setManualPasswordOpen(false);
    setManualPasswordInput('');
  };

  const handleRemoveStaff = async (member: StaffMember) => {
    if (confirmRemoveId !== member.uid) {
      setConfirmRemoveId(member.uid);
      return;
    }
    await deleteStaffMember(member.uid);
    if (isOwnerAccount && vaultCredDocsByStaffUid[member.uid]) {
      try {
        await deleteVaultEntry(member.uid);
      } catch {
        // Non-blocking vault cleanup
      }
      setVaultDocs((prev) => prev.filter((d) => d.entryId !== member.uid));
      setDecryptedVault((prev) => {
        const next = { ...prev };
        delete next[member.uid];
        return next;
      });
    }
    setConfirmRemoveId(null);
    setSelectedMemberUid(null);
  };

  const handleSaveStaffName = async (member: StaffMember) => {
    const trimmed = editingNameValue.trim();
    if (!trimmed) return;
    setSavingName(true);
    try {
      if (member.uid === user?.uid) {
        await updateMyDisplayName(trimmed);
      } else {
        await updateStaffMember(member.uid, { displayName: trimmed });
      }
      setEditingName(false);
    } finally {
      setSavingName(false);
    }
  };

  const formatLoginMessage = (username: string, password: string) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `JB Estates Login\n${origin ? `Link: ${origin}\n` : ''}Sign-in Name: ${username}\nPassword: ${password}`;
  };

  const copyText = async (value: string, fieldKey: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(fieldKey);
      setTimeout(() => setCopiedField((cur) => (cur === fieldKey ? null : cur)), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  const copyCredentials = async () => {
    if (!createdBanner) return;
    try {
      await navigator.clipboard.writeText(
        formatLoginMessage(createdBanner.username, createdBanner.password),
      );
      setCopiedBanner(true);
      setTimeout(() => setCopiedBanner(false), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  const openIssueNewLoginFor = (member: StaffMember) => {
    const base = (member.username || member.displayName)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 14);
    const existingNames = new Set(
      staffMembers.map((m) => (m.username || '').toLowerCase()).filter(Boolean),
    );
    let suggested = `${base}2`;
    let n = 2;
    while (existingNames.has(suggested)) {
      n += 1;
      suggested = `${base}${n}`;
    }
    setSelectedMemberUid(null);
    setReplacingMember(member);
    setCreateError(null);
    setNewAccount({
      displayName: member.displayName,
      username: suggested,
      password: '',
      role: normalizeRole(member.role),
      propertyIds:
        normalizeRole(member.role) === 'admin'
          ? []
          : member.propertyIds && member.propertyIds.length > 0
            ? member.propertyIds
            : defaultAssignedPropertyIds,
    });
    setCreateModalOpen(true);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <span className="text-xs sm:text-sm font-semibold text-slate-500">
          {staffMembers.filter((m) => m.active).length} active accounts
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setInviteError(null);
              setInviteForm({
                displayName: '',
                email: '',
                role: 'staff',
                propertyIds: defaultAssignedPropertyIds,
              });
              setInviteModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] bg-white border border-slate-200 hover:border-slate-400 text-[#111827] text-xs sm:text-sm font-semibold rounded-lg"
          >
            <Mail className="w-4 h-4 text-slate-500" />
            <span>Google Invite</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setReplacingMember(null);
              setCreateError(null);
              setNewAccount({
                displayName: '',
                username: '',
                password: '',
                role: 'staff',
                propertyIds: defaultAssignedPropertyIds,
              });
              setCreateModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs sm:text-sm font-semibold rounded-lg"
          >
            <KeyRound className="w-4 h-4" />
            <span>Create Login</span>
          </button>
        </div>
      </div>

      {/* OWNER-ONLY ENCRYPTED ADMIN LOGIN VAULT BAR */}
      {isOwnerAccount && !vaultLoading && (
        <div
          className={`bg-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 border ${
            vaultPasscode ? 'border-[#0E5A45]' : 'border-slate-200'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                vaultPasscode
                  ? 'border-[#0E5A45]/30 bg-emerald-50/60 text-[#0E5A45]'
                  : 'border-slate-200 bg-slate-50 text-slate-600'
              }`}
            >
              {vaultPasscode ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#111827]">
                {vaultPasscode
                  ? 'Admin Login Vault unlocked'
                  : vaultMetaDoc
                    ? 'Admin Login Vault'
                    : 'Set up Admin Login Vault'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                {vaultPasscode
                  ? `${savedVaultCount} saved ${savedVaultCount === 1 ? 'login' : 'logins'} · tap any person below to view or copy.`
                  : vaultMetaDoc
                    ? `${savedVaultCount} encrypted ${savedVaultCount === 1 ? 'login' : 'logins'} saved · unlock with your passcode to view passwords.`
                    : 'Keep staff sign-in names and passwords encrypted with your own passcode so only you can view them anytime.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {vaultPasscode ? (
              <button
                type="button"
                onClick={lockVault}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] bg-white border border-slate-200 hover:border-[#111827] text-[#111827] text-xs font-semibold rounded-lg"
              >
                <Lock className="w-3.5 h-3.5 text-slate-500" />
                <span>Lock Vault</span>
              </button>
            ) : vaultMetaDoc ? (
              <button
                type="button"
                onClick={() => openVaultModal('unlock')}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Unlock Passwords</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openVaultModal('setup')}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Set Up Vault</span>
              </button>
            )}
          </div>
        </div>
      )}

      {createdBanner && (
        <div className="bg-white border border-[#0E5A45] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#111827]">
              Login ready for {createdBanner.displayName}
            </p>
            <p className="text-xs sm:text-sm font-semibold text-[#0E5A45] mt-0.5 break-words">
              Sign-in Name: {createdBanner.username} · Password: {createdBanner.password}
            </p>
            {isOwnerAccount && (
              <p className="text-xs text-slate-500 mt-1">
                {createdBanner.savedToVault
                  ? 'Saved encrypted in your Admin Login Vault.'
                  : 'Vault is locked — save this login to your Admin Login Vault to view it later.'}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isOwnerAccount && !createdBanner.savedToVault && (
              <button
                type="button"
                onClick={() =>
                  openVaultModal(vaultMetaDoc ? 'unlock' : 'setup', {
                    pendingSave: {
                      staffUid: createdBanner.uid,
                      username: createdBanner.username,
                      password: createdBanner.password,
                    },
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 min-h-[36px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Save to Vault</span>
              </button>
            )}
            <button
              type="button"
              onClick={copyCredentials}
              className="inline-flex items-center gap-1.5 px-3 min-h-[36px] bg-white border border-slate-200 hover:border-[#0E5A45] text-[#111827] text-xs font-semibold rounded-lg"
            >
              {copiedBanner ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedBanner ? 'Copied!' : 'Copy Login'}
            </button>
            <button
              type="button"
              onClick={() => setCreatedBanner(null)}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-500"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {pendingRequests.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3 border-b border-slate-100 text-xs sm:text-sm font-bold text-[#111827]">
            People Asking for Access ({pendingRequests.length})
          </div>
          <div className="divide-y divide-slate-100">
            {pendingRequests.map((req) => {
              const reqRole: SelectableRole = requestRoles[req.uid] || 'staff';
              const reqProps =
                requestPropertyIds[req.uid] !== undefined
                  ? requestPropertyIds[req.uid]
                  : defaultAssignedPropertyIds;
              return (
                <div key={req.id} className="px-4 sm:px-5 py-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111827] break-words">
                        {req.displayName}
                      </p>
                      <p className="text-xs text-slate-500 break-words">{req.email}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        aria-label={`Role for ${req.displayName}`}
                        value={reqRole}
                        onChange={(e) =>
                          setRequestRoles((prev) => ({
                            ...prev,
                            [req.uid]: e.target.value as SelectableRole,
                          }))
                        }
                        className="min-h-[36px] px-2.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg text-[#111827]"
                      >
                        <option value="staff">Staff</option>
                        <option value="manager">Manager</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button
                        type="button"
                        disabled={reqRole !== 'admin' && reqProps.length === 0}
                        onClick={() =>
                          approveAccessRequest({
                            uid: req.uid,
                            email: req.email,
                            displayName: req.displayName,
                            role: reqRole,
                            permissions: getPermissionsForRole(reqRole),
                            propertyIds: reqRole === 'admin' ? [] : reqProps.slice(0, 1),
                          })
                        }
                        className="px-3.5 min-h-[36px] bg-[#0E5A45] text-white text-xs font-semibold rounded-lg disabled:opacity-50"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => declineAccessRequest(req.uid)}
                        className="px-3.5 min-h-[36px] bg-white border border-slate-200 text-[#111827] text-xs font-semibold rounded-lg"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                  {reqRole === 'admin' ? (
                    <p className="text-[11px] text-slate-500">
                      Admin logins automatically get single-login access to all properties.
                    </p>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold text-slate-500 mr-1">
                        Assigned Property:
                      </span>
                      {propertyOptions.map((prop) => {
                        const selected = reqProps[0] === prop.id;
                        return (
                          <button
                            key={prop.id}
                            type="button"
                            onClick={() =>
                              setRequestPropertyIds((prev) => ({
                                ...prev,
                                [req.uid]: selectSinglePropertyId(prop.id),
                              }))
                            }
                            className={`px-2.5 min-h-[28px] text-[11px] font-semibold rounded-md border transition-colors ${
                              selected
                                ? 'bg-[#111827] text-white border-[#111827]'
                                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            {prop.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
        {sortedStaff.map((member) => {
          const isSelf = member.uid === user?.uid;
          const isBootstrap = member.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
          const hasVaultEntry = Boolean(vaultCredDocsByStaffUid[member.uid]);
          const roleText = isBootstrap ? 'Owner' : getRoleLabel(member.role);
          const propSummary = formatPropertySummary(member.role, member.propertyIds, isBootstrap);

          return (
            <button
              key={member.id}
              type="button"
              onClick={() => openMemberProfile(member)}
              className="w-full px-4 sm:px-5 py-3.5 text-left flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100/70 transition-colors"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm sm:text-base font-bold text-[#111827] break-words">
                    {member.displayName}
                  </span>
                  {isSelf && (
                    <span className="text-xs font-semibold text-[#0E5A45]">You</span>
                  )}
                  {!member.active && (
                    <span className="text-xs font-semibold text-red-700">Paused</span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5 break-words">
                  {member.username
                    ? `Sign-in name: ${member.username}${
                        isOwnerAccount && hasVaultEntry ? ' · In vault' : ''
                      }`
                    : `Google: ${member.email}`}
                </p>
                <p
                  className={`text-[11px] mt-0.5 font-medium break-words ${
                    propSummary.unassigned ? 'text-amber-700' : 'text-slate-500'
                  }`}
                >
                  {propSummary.text}
                </p>
              </div>

              <div className="text-right shrink-0">
                <span className="block text-xs font-semibold text-[#111827]">
                  {roleText}
                </span>
                <span
                  className={`block text-[11px] font-medium ${
                    !member.active ? 'text-red-700' : 'text-slate-500'
                  }`}
                >
                  {member.active ? 'Active' : 'Paused'}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* ACCOUNT DETAILS SHEET */}
      <ModalSheet
        open={Boolean(selectedMember)}
        onClose={() => {
          setSelectedMemberUid(null);
          setConfirmRemoveId(null);
          setEditingName(false);
          setManualPasswordOpen(false);
          setManualPasswordInput('');
        }}
        title={selectedMember?.displayName || 'Account'}
      >
        {selectedMember &&
          (() => {
            const member = selectedMember;
            const isSelf = member.uid === user?.uid;
            const isBootstrap = member.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;

            return (
              <div className="space-y-4">
                <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                  {editingName ? (
                    <div className="space-y-2.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        Display Name
                      </label>
                      <input
                        type="text"
                        autoFocus
                        maxLength={120}
                        value={editingNameValue}
                        onChange={(e) => setEditingNameValue(e.target.value)}
                        className="w-full min-h-[42px] px-3 text-sm bg-white border border-slate-300 rounded-lg"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingName(false)}
                          className="px-3 min-h-[36px] bg-white border border-slate-200 text-slate-600 text-xs font-semibold rounded-lg"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingName || !editingNameValue.trim()}
                          onClick={() => handleSaveStaffName(member)}
                          className="px-4 min-h-[36px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg disabled:opacity-50"
                        >
                          {savingName ? 'Saving…' : 'Save Name'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-base font-bold text-[#111827] break-words">
                            {member.displayName}
                          </p>
                          {isSelf && (
                            <span className="text-xs font-semibold text-[#0E5A45]">You</span>
                          )}
                          {!member.active && (
                            <span className="text-xs font-semibold text-red-700">Paused</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5 break-words">
                          {member.username || member.email}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingNameValue(member.displayName);
                          setEditingName(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-xs font-semibold text-slate-600 hover:text-[#111827] bg-white border border-slate-200 hover:border-slate-400 rounded-lg shrink-0"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Rename</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Role Selector Card */}
                {(() => {
                  const currentRole = isBootstrap ? 'admin' : normalizeRole(member.role);
                  const isBusyRole = savingRoleUid === member.uid;
                  const justSavedRole = roleSavedUid === member.uid;

                  return (
                    <div className="border border-slate-200 rounded-xl p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700">Role</span>
                        {isBootstrap ? (
                          <span className="text-xs font-semibold text-[#0E5A45]">
                            Owner (Admin)
                          </span>
                        ) : isBusyRole ? (
                          <span className="text-xs text-slate-500">Saving…</span>
                        ) : justSavedRole ? (
                          <span className="text-xs font-semibold text-[#0E5A45]">Saved</span>
                        ) : null}
                      </div>

                      {!isBootstrap && !isSelf ? (
                        <>
                          <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 rounded-lg">
                            {ROLE_OPTIONS.map((opt) => {
                              const active = currentRole === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={isBusyRole}
                                  onClick={() => handleRoleChange(member, opt.id)}
                                  className={`min-h-[36px] text-xs font-semibold rounded-md transition-colors disabled:opacity-60 ${
                                    active
                                      ? 'bg-[#111827] text-white'
                                      : 'text-slate-600 hover:text-[#111827]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                          <p className="text-xs text-slate-500 leading-relaxed">
                            {getRoleHint(currentRole)}
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-slate-500 leading-relaxed">
                          Primary owner account with full access, team management, and the encrypted
                          Admin Login Vault.
                        </p>
                      )}
                    </div>
                  );
                })()}

                {/* Property Access Card */}
                {(() => {
                  const currentRole = isBootstrap ? 'admin' : normalizeRole(member.role);
                  const assignedIds = member.propertyIds || [];
                  const isBusyProps = savingPropsUid === member.uid;
                  const justSavedProps = propsSavedUid === member.uid;

                  return (
                    <div className="border border-slate-200 rounded-xl p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700">
                          Property Access
                        </span>
                        {isBootstrap || currentRole === 'admin' ? (
                          <span className="text-xs font-semibold text-[#0E5A45]">
                            All properties
                          </span>
                        ) : isBusyProps ? (
                          <span className="text-xs text-slate-500">Saving…</span>
                        ) : justSavedProps ? (
                          <span className="text-xs font-semibold text-[#0E5A45]">Saved</span>
                        ) : null}
                      </div>

                      {isBootstrap || currentRole === 'admin' ? (
                        <p className="text-xs text-slate-500 leading-relaxed">
                          Admin accounts use a single login with automatic access to switch across
                          all JB Estates properties.
                        </p>
                      ) : (
                        <>
                          <div className="flex flex-wrap gap-1.5">
                            {propertyOptions.map((prop) => {
                              const selected = assignedIds[0] === prop.id;
                              return (
                                <button
                                  key={prop.id}
                                  type="button"
                                  disabled={isBusyProps || isSelf}
                                  onClick={() => handleSelectMemberProperty(member, prop.id)}
                                  className={`px-3 min-h-[34px] text-xs font-semibold rounded-lg border transition-colors disabled:opacity-60 ${
                                    selected
                                      ? 'bg-[#111827] text-white border-[#111827]'
                                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                                  }`}
                                >
                                  {prop.name}
                                </button>
                              );
                            })}
                          </div>
                          <p
                            className={`text-xs leading-relaxed ${
                              assignedIds.length === 0 ? 'text-amber-700 font-medium' : 'text-slate-500'
                            }`}
                          >
                            {assignedIds.length === 0
                              ? 'Select the property this person is assigned to so they can sign in.'
                              : 'Locked strictly to this single property on sign-in. Only Admins can view across all properties.'}
                          </p>
                        </>
                      )}
                    </div>
                  );
                })()}

                {/* Sign-in Details Card */}
                {(() => {
                  const isPasswordLogin = Boolean(member.username);
                  const decryptedEntry = decryptedVault[member.uid];
                  const sessionPwd = member.username
                    ? sessionPasswords[member.username.toLowerCase()]
                    : undefined;
                  const visiblePwd = decryptedEntry?.password || sessionPwd;
                  const hasEncryptedEntry = Boolean(vaultCredDocsByStaffUid[member.uid]);
                  const isRevealed = revealedPasswordUid === member.uid;
                  const loginIdentifier = member.username || member.email;

                  return (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 text-sm overflow-hidden">
                      <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs text-slate-500">
                            {isPasswordLogin ? 'Sign-in Name' : 'Google Email'}
                          </p>
                          <p className="font-semibold text-[#111827] mt-0.5 break-words">
                            {loginIdentifier}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(loginIdentifier, 'identifier')}
                          className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-400 rounded-lg shrink-0"
                        >
                          {copiedField === 'identifier' ? (
                            <Check className="w-3.5 h-3.5 text-[#0E5A45]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-slate-500" />
                          )}
                          <span>{copiedField === 'identifier' ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>

                      {isPasswordLogin && (
                        <div className="px-4 py-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs text-slate-500">Password</p>
                              {visiblePwd ? (
                                <p className="font-semibold text-[#111827] mt-0.5 tabular-nums break-words">
                                  {isRevealed ? visiblePwd : '••••••••'}
                                </p>
                              ) : isOwnerAccount && hasEncryptedEntry && !vaultPasscode ? (
                                <p className="text-xs font-medium text-slate-600 mt-0.5">
                                  Locked in Admin Login Vault
                                </p>
                              ) : (
                                <p className="text-xs font-medium text-slate-600 mt-0.5">
                                  Not saved in vault yet
                                </p>
                              )}
                            </div>

                            {visiblePwd && (
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedPasswordUid((cur) =>
                                    cur === member.uid ? null : member.uid,
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 min-h-[32px] text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-400 rounded-lg shrink-0"
                              >
                                {isRevealed ? (
                                  <>
                                    <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                                    <span>Hide</span>
                                  </>
                                ) : (
                                  <>
                                    <Eye className="w-3.5 h-3.5 text-slate-500" />
                                    <span>Show</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>

                          {visiblePwd ? (
                            <div className="space-y-2">
                              <button
                                type="button"
                                onClick={() =>
                                  copyText(
                                    formatLoginMessage(member.username!, visiblePwd),
                                    'full_login',
                                  )
                                }
                                className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg"
                              >
                                {copiedField === 'full_login' ? (
                                  <Check className="w-3.5 h-3.5" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {copiedField === 'full_login'
                                    ? 'Login Copied!'
                                    : 'Copy Login to Send'}
                                </span>
                              </button>

                              {isOwnerAccount && !hasEncryptedEntry && !vaultPasscode && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openVaultModal(vaultMetaDoc ? 'unlock' : 'setup', {
                                      pendingSave: {
                                        staffUid: member.uid,
                                        username: member.username!,
                                        password: visiblePwd,
                                      },
                                      returnToMemberUid: member.uid,
                                    })
                                  }
                                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[36px] bg-white border border-slate-200 hover:border-[#0E5A45] text-[#111827] text-xs font-semibold rounded-lg"
                                >
                                  <Lock className="w-3.5 h-3.5 text-slate-600" />
                                  <span>Save to Admin Login Vault</span>
                                </button>
                              )}

                              {!isSelf && !isBootstrap && (
                                <button
                                  type="button"
                                  onClick={() => openIssueNewLoginFor(member)}
                                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[36px] bg-white border border-slate-200 hover:border-[#111827] text-[#111827] text-xs font-semibold rounded-lg"
                                >
                                  <RefreshCw className="w-3.5 h-3.5 text-slate-600" />
                                  <span>Issue New Login</span>
                                </button>
                              )}
                            </div>
                          ) : isOwnerAccount && hasEncryptedEntry && !vaultPasscode ? (
                            <button
                              type="button"
                              onClick={() =>
                                openVaultModal('unlock', { returnToMemberUid: member.uid })
                              }
                              className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg"
                            >
                              <Unlock className="w-3.5 h-3.5" />
                              <span>Unlock Vault to View Password</span>
                            </button>
                          ) : isOwnerAccount ? (
                            <div className="space-y-2.5">
                              <p className="text-xs text-slate-500 leading-relaxed">
                                {vaultPasscode
                                  ? 'This account was created before your Login Vault. Save their current password below if you know it, or issue a fresh login.'
                                  : vaultMetaDoc
                                    ? 'No password is saved for this older login yet. Unlock your vault to save it, or issue a fresh login.'
                                    : 'Older passwords cannot be read back automatically. Set up your Admin Login Vault to store passwords safely going forward.'}
                              </p>

                              {vaultPasscode ? (
                                manualPasswordOpen ? (
                                  <div className="space-y-2 pt-1">
                                    <input
                                      type="text"
                                      autoFocus
                                      minLength={6}
                                      placeholder="Enter their current password"
                                      value={manualPasswordInput}
                                      onChange={(e) => setManualPasswordInput(e.target.value)}
                                      className="w-full min-h-[40px] px-3 text-sm bg-white border border-slate-300 rounded-lg"
                                    />
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setManualPasswordOpen(false);
                                          setManualPasswordInput('');
                                        }}
                                        className="flex-1 min-h-[36px] bg-white border border-slate-200 text-slate-600 text-xs font-semibold rounded-lg"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="button"
                                        disabled={
                                          savingManualPassword ||
                                          manualPasswordInput.trim().length < 6
                                        }
                                        onClick={() => handleSaveManualPassword(member)}
                                        className="flex-1 min-h-[36px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg disabled:opacity-50"
                                      >
                                        {savingManualPassword ? 'Saving…' : 'Save to Vault'}
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setManualPasswordOpen(true)}
                                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg"
                                  >
                                    <KeyRound className="w-3.5 h-3.5" />
                                    <span>Save Existing Password</span>
                                  </button>
                                )
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openVaultModal(vaultMetaDoc ? 'unlock' : 'setup', {
                                      returnToMemberUid: member.uid,
                                    })
                                  }
                                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] bg-[#0E5A45] hover:bg-[#094434] text-white text-xs font-semibold rounded-lg"
                                >
                                  <Unlock className="w-3.5 h-3.5" />
                                  <span>
                                    {vaultMetaDoc ? 'Unlock Vault' : 'Set Up Admin Login Vault'}
                                  </span>
                                </button>
                              )}

                              {!isSelf && !isBootstrap && (
                                <button
                                  type="button"
                                  onClick={() => openIssueNewLoginFor(member)}
                                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] bg-white border border-slate-200 hover:border-[#111827] text-[#111827] text-xs font-semibold rounded-lg"
                                >
                                  <RefreshCw className="w-3.5 h-3.5 text-slate-600" />
                                  <span>Issue New Login</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <p className="text-xs text-slate-500 leading-relaxed">
                                Saved passwords can only be unlocked from the owner Google account.
                              </p>
                              {!isSelf && !isBootstrap && (
                                <button
                                  type="button"
                                  onClick={() => openIssueNewLoginFor(member)}
                                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] bg-white border border-slate-200 hover:border-[#111827] text-[#111827] text-xs font-semibold rounded-lg"
                                >
                                  <RefreshCw className="w-3.5 h-3.5 text-slate-600" />
                                  <span>Issue New Login</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {!isSelf && !isBootstrap && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleActive(member)}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 min-h-[42px] text-xs font-semibold rounded-xl border ${
                        member.active
                          ? 'bg-white border-slate-200 text-[#111827] hover:bg-slate-50'
                          : 'bg-white border-[#0E5A45] text-[#0E5A45]'
                      }`}
                    >
                      {member.active ? (
                        <>
                          <UserMinus className="w-3.5 h-3.5" />
                          <span>Pause Login</span>
                        </>
                      ) : (
                        <>
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Reactivate</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRemoveStaff(member)}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 min-h-[42px] text-xs font-semibold rounded-xl border ${
                        confirmRemoveId === member.uid
                          ? 'bg-red-700 text-white border-red-700'
                          : 'text-red-700 bg-white border-red-200 hover:bg-red-50'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{confirmRemoveId === member.uid ? 'Tap Again' : 'Remove'}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })()}
      </ModalSheet>

      {/* VAULT SETUP / UNLOCK SHEET */}
      <ModalSheet
        open={Boolean(vaultModalMode)}
        onClose={() => {
          setVaultModalMode(null);
          setVaultError(null);
          setConfirmResetVault(false);
          setPendingVaultSave(null);
          if (reopenMemberUid) {
            setSelectedMemberUid(reopenMemberUid);
            setReopenMemberUid(null);
          }
        }}
        title={
          vaultModalMode === 'setup'
            ? 'Set Up Admin Login Vault'
            : 'Unlock Admin Login Vault'
        }
      >
        {vaultError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {vaultError}
          </div>
        )}

        {vaultModalMode === 'setup' ? (
          <form onSubmit={handleVaultSetupSubmit} className="space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed">
              Choose a private Vault Passcode. Every staff login you create or save will be
              encrypted on your device before it is stored, and only your owner Google account can
              access it.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Vault Passcode (at least 6 characters)
              </label>
              <input
                type="password"
                required
                autoFocus
                minLength={6}
                placeholder="Choose a passcode you will remember"
                value={vaultInputPasscode}
                onChange={(e) => setVaultInputPasscode(e.target.value)}
                className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Confirm Vault Passcode
              </label>
              <input
                type="password"
                required
                minLength={6}
                placeholder="Enter the same passcode again"
                value={vaultConfirmPasscode}
                onChange={(e) => setVaultConfirmPasscode(e.target.value)}
                className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>
            <p className="text-xs text-slate-500">
              This passcode is never saved on the server. Keep it somewhere safe so you can unlock
              your saved staff logins from any device.
            </p>
            <button
              type="submit"
              disabled={vaultBusy}
              className="w-full min-h-[46px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
            >
              {vaultBusy ? 'Setting up…' : 'Create Vault & Unlock'}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <form onSubmit={handleVaultUnlockSubmit} className="space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Enter your Vault Passcode to view and copy saved staff passwords during this
                session.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Vault Passcode
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  placeholder="Enter your vault passcode"
                  value={vaultInputPasscode}
                  onChange={(e) => setVaultInputPasscode(e.target.value)}
                  className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={vaultBusy}
                className="w-full min-h-[46px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
              >
                {vaultBusy ? 'Unlocking…' : 'Unlock Vault'}
              </button>
            </form>

            <div className="pt-3 border-t border-slate-100">
              {confirmResetVault ? (
                <div className="space-y-2.5">
                  <p className="text-xs text-red-700 leading-relaxed">
                    Resetting clears saved vault notes so you can pick a new passcode. It does not
                    delete any staff accounts, bookings, or records.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmResetVault(false)}
                      className="flex-1 min-h-[38px] bg-white border border-slate-200 text-slate-700 text-xs font-semibold rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={handleResetVault}
                      className="flex-1 min-h-[38px] bg-red-700 text-white text-xs font-semibold rounded-lg disabled:opacity-60"
                    >
                      {vaultBusy ? 'Resetting…' : 'Confirm Reset'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleResetVault}
                  className="text-xs font-semibold text-slate-500 hover:text-red-700"
                >
                  Forgot passcode? Reset vault
                </button>
              )}
            </div>
          </div>
        )}
      </ModalSheet>

      {pendingInvites.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3 border-b border-slate-100 text-xs sm:text-sm font-bold text-[#111827]">
            Pending Google Invites ({pendingInvites.length})
          </div>
          <div className="divide-y divide-slate-100">
            {pendingInvites.map((inv) => {
              const propSummary = formatPropertySummary(inv.role, inv.propertyIds);
              return (
                <div
                  key={inv.id}
                  className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111827] break-words">
                      {inv.displayName}
                    </p>
                    <p className="text-xs text-slate-500 break-words">
                      {inv.email} · {getRoleLabel(inv.role)} · {propSummary.text}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteStaffInvite(inv.id)}
                    className="px-3 min-h-[34px] text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg shrink-0"
                  >
                    Cancel
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* CREATE LOGIN SHEET */}
      <ModalSheet
        open={createModalOpen}
        onClose={() => {
          setCreateModalOpen(false);
          setReplacingMember(null);
        }}
        title={replacingMember ? `New Login for ${replacingMember.displayName}` : 'Create a Login'}
      >
        {createError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {createError}
          </div>
        )}

        <p className="text-xs text-slate-500 mb-4">
          {replacingMember
            ? `Creates a fresh Sign-in Name & Password and automatically pauses the old login (${replacingMember.username || replacingMember.email}).`
            : 'Creates a simple Sign-in Name & Password that works on any phone or computer.'}
        </p>

        <form onSubmit={handleCreateLogin} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Person&apos;s Name
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Sarah, Peter, Grace"
              value={newAccount.displayName}
              onChange={(e) => {
                const val = e.target.value;
                setNewAccount((p) => ({
                  ...p,
                  displayName: val,
                  username:
                    p.username === ''
                      ? val.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16)
                      : p.username,
                }));
              }}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Sign-in Name
            </label>
            <input
              type="text"
              required
              placeholder="Short name they type to sign in"
              value={newAccount.username}
              onChange={(e) => setNewAccount((p) => ({ ...p, username: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Password (at least 6 letters or numbers)
            </label>
            <input
              type="text"
              required
              minLength={6}
              placeholder="e.g. jbestates2026"
              value={newAccount.password}
              onChange={(e) => setNewAccount((p) => ({ ...p, password: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Role</label>
            <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 rounded-lg">
              {ROLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setNewAccount((p) => ({
                      ...p,
                      role: opt.id,
                      propertyIds:
                        opt.id === 'admin'
                          ? []
                          : p.propertyIds.length > 0
                            ? p.propertyIds
                            : defaultAssignedPropertyIds,
                    }))
                  }
                  className={`min-h-[38px] text-xs font-semibold rounded-md transition-colors ${
                    newAccount.role === opt.id
                      ? 'bg-[#111827] text-white'
                      : 'text-slate-600 hover:text-[#111827]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              {getRoleHint(newAccount.role)}
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Assigned Property</label>
            {newAccount.role === 'admin' ? (
              <p className="text-xs text-[#0E5A45] bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 font-medium">
                Admins automatically get a single login with access to all JB Estates properties.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {propertyOptions.map((prop) => {
                    const selected = newAccount.propertyIds[0] === prop.id;
                    return (
                      <button
                        key={prop.id}
                        type="button"
                        onClick={() =>
                          setNewAccount((p) => ({
                            ...p,
                            propertyIds: selectSinglePropertyId(prop.id),
                          }))
                        }
                        className={`px-3 min-h-[36px] text-xs font-semibold rounded-lg border transition-colors ${
                          selected
                            ? 'bg-[#111827] text-white border-[#111827]'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        {prop.name}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-slate-500">
                  Locked strictly to this single property on sign-in. Only Admins can view across all properties.
                </p>
              </>
            )}
          </div>

          {isOwnerAccount && (
            <p className="text-xs text-slate-500">
              {vaultPasscode
                ? 'This login will be saved automatically in your unlocked Admin Login Vault.'
                : 'Unlock your Admin Login Vault to save this password automatically for later.'}
            </p>
          )}

          <button
            type="submit"
            disabled={creatingAccount}
            className="w-full min-h-[46px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
          >
            {creatingAccount ? 'Creating…' : 'Create Login'}
          </button>
        </form>
      </ModalSheet>

      {/* GOOGLE INVITE SHEET */}
      <ModalSheet
        open={inviteModalOpen}
        onClose={() => setInviteModalOpen(false)}
        title="Invite by Google Email"
      >
        {inviteError && (
          <div className="mb-4 p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {inviteError}
          </div>
        )}
        <form onSubmit={handleSendInvite} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Name</label>
            <input
              type="text"
              required
              placeholder="Person's name"
              value={inviteForm.displayName}
              onChange={(e) => setInviteForm((p) => ({ ...p, displayName: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Google Email
            </label>
            <input
              type="email"
              required
              placeholder="name@gmail.com"
              value={inviteForm.email}
              onChange={(e) => setInviteForm((p) => ({ ...p, email: e.target.value }))}
              className="w-full min-h-[44px] px-3 text-sm bg-white border border-slate-200 rounded-lg"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Role</label>
            <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 rounded-lg">
              {ROLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setInviteForm((p) => ({
                      ...p,
                      role: opt.id,
                      propertyIds:
                        opt.id === 'admin'
                          ? []
                          : p.propertyIds.length > 0
                            ? p.propertyIds
                            : defaultAssignedPropertyIds,
                    }))
                  }
                  className={`min-h-[38px] text-xs font-semibold rounded-md transition-colors ${
                    inviteForm.role === opt.id
                      ? 'bg-[#111827] text-white'
                      : 'text-slate-600 hover:text-[#111827]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              {getRoleHint(inviteForm.role)}
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Assigned Property</label>
            {inviteForm.role === 'admin' ? (
              <p className="text-xs text-[#0E5A45] bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 font-medium">
                Admins automatically get a single login with access to all JB Estates properties.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {propertyOptions.map((prop) => {
                    const selected = inviteForm.propertyIds[0] === prop.id;
                    return (
                      <button
                        key={prop.id}
                        type="button"
                        onClick={() =>
                          setInviteForm((p) => ({
                            ...p,
                            propertyIds: selectSinglePropertyId(prop.id),
                          }))
                        }
                        className={`px-3 min-h-[36px] text-xs font-semibold rounded-lg border transition-colors ${
                          selected
                            ? 'bg-[#111827] text-white border-[#111827]'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        {prop.name}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-slate-500">
                  Locked strictly to this single property on sign-in. Only Admins can view across all properties.
                </p>
              </>
            )}
          </div>

          <button
            type="submit"
            disabled={savingInvite}
            className="w-full min-h-[46px] bg-[#0E5A45] hover:bg-[#094434] text-white text-sm font-semibold rounded-xl disabled:opacity-60"
          >
            {savingInvite ? 'Saving…' : 'Save Invite'}
          </button>
        </form>
      </ModalSheet>
    </div>
  );
}
