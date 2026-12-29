import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import {
  Bike,
  Booking,
  Expense,
  FinancialSettings,
  UserRole,
  BookingStatus,
  BikeStatus
} from '../types';
import {
  INITIAL_BIKES,
  INITIAL_BOOKINGS,
  INITIAL_EXPENSES,
  INITIAL_FINANCIAL_SETTINGS
} from '../data/initialData';
import {
  getCurrentTimeStr,
  getTodayDateStr,
  checkBikeBookingConflict,
  getMondaySundayWeekRange
} from '../utils/scheduleUtils';
import { canManageOperations, canViewFinancials } from '../utils/rolePermissions';
import {
  db,
  handleFirestoreError,
  cleanForFirestore,
  clearProductionData,
  updateBookingGroup,
  OperationType,
} from '../database';
import { getBookingTotalPrice } from '../utils/bookingUtils';
import { calculateFinancialBreakdown } from '../utils/financeUtils';
import {
  authenticateStaff as authenticateStaffSession,
  getSessionRole,
  switchToCustomerSession,
  type StaffRole,
} from '../session';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  getDocs,
  getDoc
} from '../database';

interface FinancialBreakdown {
  grossRevenue: number;
  capitalAmount: number;
  maintenanceAllocation: number;
  contentAllocation: number;
  operationalAllocation: number;
  totalAllocations: number;
  netProfit: number;
  partner1Share: number;
  partner2Share: number;
  actualMaintenanceSpent: number;
  actualContentSpent: number;
  actualOperationalSpent: number;
  totalActualExpenses: number;
  actualNetProfit: number;
  actualPartner1Share: number;
  actualPartner2Share: number;
}

interface AppContextType {
  currentRole: UserRole;
  setCurrentRole: (role: UserRole) => void;
  authenticateStaff: (role: StaffRole, pin: string) => Promise<void>;
  bikes: Bike[];
  bookings: Booking[];
  expenses: Expense[];
  financialSettings: FinancialSettings;
  addBike: (bike: Omit<Bike, 'id' | 'totalRentedCount'>) => Promise<void>;
  updateBike: (id: string, updated: Partial<Bike>) => Promise<void>;
  deleteBike: (id: string) => Promise<void>;
  updateBikeStatus: (id: string, status: BikeStatus) => Promise<void>;
  addBooking: (booking: Omit<Booking, 'id' | 'bookingCode' | 'createdAt'>) => Promise<Booking>;
  updateBooking: (id: string, updated: Partial<Booking>) => Promise<void>;
  updateBookingStatus: (id: string, status: BookingStatus, returnDetails?: string | Partial<Booking>) => Promise<void>;
  updateBookingGroupStatus: (ids: string[], status: 'booking' | 'sedang di luar', details?: Partial<Booking>) => Promise<void>;
  accGroupBookings: (groupBookingCode: string, staffName?: string) => Promise<void>;
  startGroupBookings: (groupBookingCode: string, staffName?: string) => Promise<void>;
  swapBookingBike: (bookingId: string, newBikeId: string, staffName?: string) => Promise<void>;
  deleteBooking: (id: string) => Promise<void>;
  addExpense: (expense: Omit<Expense, 'id'>) => Promise<void>;
  deleteExpense: (id: string) => Promise<void>;
  updateFinancialSettings: (settings: Partial<FinancialSettings>) => Promise<void>;
  resetToDefaults: () => Promise<void>;
  clearAllProductionData: () => Promise<void>;
  forceSyncCloud: () => Promise<{ success: boolean; message: string }>;
  isCloudConnected: boolean;
  isCloudSyncing: boolean;
  lastCloudSyncTime: string;
  // Stats
  bikesOutToday: number;
  bikesOutThisWeek: number;
  bikesOutThisMonth: number;
  todayRevenue: number;
  thisWeekRevenue: number;
  thisMonthRevenue: number;
  pendingPotentialRevenue: number;
  activeBookingsCount: number;
  availableBikesCount: number;
  maintenanceBikesCount: number;
  financialBreakdown: FinancialBreakdown;
  selectedMonth: string; // YYYY-MM
  setSelectedMonth: (month: string) => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const isRentalBikeReserved = (status: BookingStatus) =>
  status === 'booking' || status === 'sedang di luar' || status === 'aktif';

const STORAGE_KEYS = {
  ROLE: 'kravent_role_prod',
  BIKES: 'kravent_bikes_prod',
  BOOKINGS: 'kravent_bookings_prod',
  EXPENSES: 'kravent_expenses_prod',
  FINANCE: 'kravent_finance_prod',
};

// Bersihkan data lama masa pengujian dari browser penyimpanan lokal
if (typeof window !== 'undefined') {
  try {
    const legacyKeys = [
      'kravent_bookings_zero_v2',
      'kravent_expenses_zero_v2',
      'kravent_bookings',
      'kravent_expenses',
      'kravent_bookings_v25',
      'kravent_bookings_v3',
    ];
    legacyKeys.forEach(k => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentRole, setCurrentRoleState] = useState<UserRole>(() => {
    try {
      if (typeof window !== 'undefined') {
        const hash = window.location.hash.toLowerCase();
        if (hash === '#katalog' || hash === '#customer' || hash === '#sewa') return 'customer';
        const params = new URLSearchParams(window.location.search);
        const roleParam = params.get('role');
        const modeParam = params.get('mode');
        if (roleParam === 'customer' || modeParam === 'customer' || modeParam === 'sewa') return 'customer';
      }
      const saved = sessionStorage.getItem(STORAGE_KEYS.ROLE);
      if (saved === 'admin' || saved === 'staf' || saved === 'karyawan' || saved === 'customer') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'customer';
  });

  const [bikes, setBikes] = useState<Bike[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.BIKES);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return [];
  });

  const [bookings, setBookings] = useState<Booking[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.BOOKINGS);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return INITIAL_BOOKINGS;
  });

  const [expenses, setExpenses] = useState<Expense[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.EXPENSES);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return INITIAL_EXPENSES;
  });

  const [financialSettings, setFinancialSettings] = useState<FinancialSettings>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.FINANCE);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return INITIAL_FINANCIAL_SETTINGS;
  });

  const [selectedMonth, setSelectedMonth] = useState<string>(() => getTodayDateStr().slice(0, 7));
  const [isCloudConnected, setIsCloudConnected] = useState<boolean>(true);
  const [isCloudSyncing, setIsCloudSyncing] = useState<boolean>(false);
  const [lastCloudSyncTime, setLastCloudSyncTime] = useState<string>('Baru saja');

  const clearStaffOnlyData = useCallback(() => {
    setBookings([]);
    setExpenses([]);
    setFinancialSettings(INITIAL_FINANCIAL_SETTINGS);
  }, []);

  // Simpan role per tab agar perubahan sesi tidak memengaruhi tab lain.
  useEffect(() => {
    sessionStorage.setItem(STORAGE_KEYS.ROLE, currentRole);
  }, [currentRole]);

  useEffect(() => {
    if (!canViewFinancials(currentRole)) {
      setExpenses([]);
      setFinancialSettings(INITIAL_FINANCIAL_SETTINGS);
    }
  }, [currentRole]);

  useEffect(() => {
    let active = true;
    const hash = window.location.hash.toLowerCase();
    const params = new URLSearchParams(window.location.search);
    const isCustomerLink =
      hash === '#sewa' || hash === '#katalog' || hash === '#customer' ||
      params.get('mode') === 'customer' || params.get('mode') === 'sewa' ||
      params.get('role') === 'customer';
    const sessionRoleRequest = isCustomerLink
      ? switchToCustomerSession().then(() => 'customer' as const)
      : getSessionRole();
    sessionRoleRequest
      .then(role => {
        if (active) {
          setCurrentRoleState(role);
          if (role === 'customer') clearStaffOnlyData();
        }
      })
      .catch(error => {
        handleFirestoreError(error, OperationType.GET, 'app_sessions/role');
      });
    return () => {
      active = false;
    };
  }, [clearStaffOnlyData]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.BIKES, JSON.stringify(bikes));
  }, [bikes]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.BOOKINGS, JSON.stringify(bookings));
  }, [bookings]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.EXPENSES, JSON.stringify(expenses));
  }, [expenses]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.FINANCE, JSON.stringify(financialSettings));
  }, [financialSettings]);

  // =========================================================================
  // Database synchronization (polled by the data adapter)
  // =========================================================================
  useEffect(() => {
    // 1. Sync Bikes
    const unsubBikes = onSnapshot<Bike>(
      collection(db, 'bikes'),
      snapshot => {
        setIsCloudConnected(true);
        const list: Bike[] = [];
        snapshot.forEach(docSnap => {
          const data = docSnap.data();
          const category: Bike['category'] = data.category === 'mtb' ? 'mtb' : 'commuter';
          if (data.category !== category) {
            updateDoc(doc(db, 'bikes', docSnap.id), { category }).catch(err =>
              handleFirestoreError(err, OperationType.UPDATE, `bikes/${docSnap.id}`)
            );
          }
          list.push({ ...data, id: docSnap.id, category });
        });

        if (snapshot.empty) {
          setBikes([]);
        } else {
          list.sort((a, b) => a.licenseNumber.localeCompare(b.licenseNumber, undefined, { numeric: true }));
          setBikes(list);
        }
        setLastCloudSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
      },
      error => {
        setIsCloudConnected(false);
        handleFirestoreError(error, OperationType.LIST, 'bikes');
      }
    );

    // 2. Sync Bookings
    const unsubBookings = onSnapshot<Booking>(
      collection(db, 'bookings'),
      snapshot => {
        setIsCloudConnected(true);
        if (snapshot.empty) {
          setBookings([]);
        } else {
          const list: Booking[] = [];
          snapshot.forEach(docSnap => {
            const data = { ...docSnap.data(), id: docSnap.id };
            list.push(data);
          });
          list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
          setBookings(list);
        }
        setLastCloudSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
      },
      error => {
        setIsCloudConnected(false);
        handleFirestoreError(error, OperationType.LIST, 'bookings');
      }
    );

    // 3. Sync Expenses
    const unsubExpenses = canViewFinancials(currentRole)
      ? onSnapshot<Expense>(
          collection(db, 'expenses'),
          snapshot => {
            setIsCloudConnected(true);
            if (snapshot.empty) {
              setExpenses([]);
            } else {
              const list: Expense[] = [];
              snapshot.forEach(docSnap => {
                list.push(docSnap.data());
              });
              list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
              setExpenses(list);
            }
            setLastCloudSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
          },
          error => {
            setIsCloudConnected(false);
            handleFirestoreError(error, OperationType.LIST, 'expenses');
          }
        )
      : () => {};

    // 4. Sync Financial Settings
    const unsubSettings = canViewFinancials(currentRole)
      ? onSnapshot<FinancialSettings>(
          doc(db, 'financial_settings', 'default'),
          docSnap => {
            setIsCloudConnected(true);
            if (docSnap.exists()) {
              setFinancialSettings(docSnap.data());
            } else {
              if (currentRole === 'admin') {
                setDoc(doc(db, 'financial_settings', 'default'), cleanForFirestore(INITIAL_FINANCIAL_SETTINGS)).catch(err =>
                  handleFirestoreError(err, OperationType.WRITE, 'financial_settings/default')
                );
              }
              setFinancialSettings(INITIAL_FINANCIAL_SETTINGS);
            }
            setLastCloudSyncTime(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
          },
          error => {
            setIsCloudConnected(false);
            handleFirestoreError(error, OperationType.GET, 'financial_settings/default');
          }
        )
      : () => {};

    return () => {
      unsubBikes();
      unsubBookings();
      unsubExpenses();
      unsubSettings();
    };
  }, [currentRole]);

  // Force Manual Sync Function: Tarik dan sinkronkan data langsung dari Cloud
  const forceSyncCloud = useCallback(async () => {
    setIsCloudSyncing(true);
    try {
      // 1. Ambil Bikes
      const bikesSnap = await getDocs<Bike>(collection(db, 'bikes'));
      if (!bikesSnap.empty) {
        const list: Bike[] = [];
        bikesSnap.forEach(d => list.push(d.data()));
        list.sort((a, b) => a.licenseNumber.localeCompare(b.licenseNumber));
        setBikes(list);
      } else {
        setBikes([]);
      }

      // 2. Ambil Bookings
      const bookingsSnap = await getDocs<Booking>(collection(db, 'bookings'));
      if (!bookingsSnap.empty) {
        const list: Booking[] = [];
        bookingsSnap.forEach(d => {
          const data = d.data();
          list.push(data);
        });
        list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setBookings(list);
      } else {
        setBookings([]);
      }

      if (canViewFinancials(currentRole)) {
        // 3. Ambil Expenses
        const expSnap = await getDocs<Expense>(collection(db, 'expenses'));
        if (!expSnap.empty) {
          const list: Expense[] = [];
          expSnap.forEach(d => list.push(d.data()));
          list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
          setExpenses(list);
        } else {
          setExpenses([]);
        }

        // 4. Ambil Settings
        const setSnap = await getDoc<FinancialSettings>(doc(db, 'financial_settings', 'default'));
        if (setSnap.exists()) {
          setFinancialSettings(setSnap.data());
        }
      }

      setIsCloudConnected(true);
      const timeStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      setLastCloudSyncTime(timeStr);
      return { success: true, message: `Sinkronisasi berhasil! Data ter-update pada pukul ${timeStr} WIB.` };
    } catch (err) {
      console.error('Force sync error:', err);
      return { success: false, message: `Gagal sinkronisasi: ${err instanceof Error ? err.message : String(err)}` };
    } finally {
      setIsCloudSyncing(false);
    }
  }, [bookings, currentRole]);

  const setCurrentRole = useCallback((role: UserRole) => {
    if (role !== 'customer') return;
    switchToCustomerSession()
      .then(() => {
        setCurrentRoleState('customer');
        clearStaffOnlyData();
      })
      .catch(error => {
        handleFirestoreError(error, OperationType.UPDATE, 'app_sessions/role');
        alert(`Gagal keluar dari akses staf: ${error instanceof Error ? error.message : String(error)}`);
      });
  }, [clearStaffOnlyData]);

  const authenticateStaff = useCallback(async (role: StaffRole, pin: string) => {
    await authenticateStaffSession(role, pin);
    setCurrentRoleState(role);
  }, []);

  const addBike = async (bikeData: Omit<Bike, 'id' | 'totalRentedCount'>) => {
    const newBike: Bike = {
      ...bikeData,
      id: `bike-${Date.now()}`,
      totalRentedCount: 0,
    };
    setBikes(prev => [newBike, ...prev]);
    try {
      await setDoc(doc(db, 'bikes', newBike.id), cleanForFirestore(newBike));
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `bikes/${newBike.id}`);
      setBikes(prev => prev.filter(b => b.id !== newBike.id));
      throw err;
    }
  };

  const updateBike = async (id: string, updated: Partial<Bike>) => {
    const previousBike = bikes.find(b => b.id === id);
    setBikes(prev => prev.map(b => (b.id === id ? { ...b, ...updated } : b)));
    try {
      await updateDoc(doc(db, 'bikes', id), cleanForFirestore(updated));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bikes/${id}`);
      if (previousBike) {
        setBikes(prev => prev.map(b => (b.id === id ? previousBike : b)));
      }
      throw err;
    }
  };

  const deleteBike = async (id: string) => {
    const previousBike = bikes.find(b => b.id === id);
    setBikes(prev => prev.filter(b => b.id !== id));
    try {
      await deleteDoc(doc(db, 'bikes', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `bikes/${id}`);
      if (previousBike) {
        setBikes(prev => prev.some(b => b.id === id)
          ? prev
          : [...prev, previousBike].sort((a, b) => a.licenseNumber.localeCompare(b.licenseNumber, undefined, { numeric: true })));
      }
      throw err;
    }
  };

  const updateBikeStatus = async (id: string, status: BikeStatus) => {
    const previousBike = bikes.find(b => b.id === id);
    setBikes(prev => prev.map(b => (b.id === id ? { ...b, status } : b)));
    try {
      await updateDoc(doc(db, 'bikes', id), { status });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bikes/${id}`);
      if (previousBike) {
        setBikes(prev => prev.map(b => (b.id === id ? previousBike : b)));
      }
      throw err;
    }
  };

  const addBooking = async (bookingData: Omit<Booking, 'id' | 'bookingCode' | 'createdAt'>): Promise<Booking> => {
    const targetBike = bikes.find(b => b.id === bookingData.bikeId);
    const conflict = checkBikeBookingConflict(
      bookingData.bikeId,
      bookingData.startDate,
      bookingData.startTime,
      bookingData.endTime,
      bookings,
      targetBike,
      undefined,
      canManageOperations(currentRole)
    );

    if (conflict.hasConflict) {
      alert(`TRANSAKSI GAGAL: ${conflict.message}`);
      throw new Error(`Double transaction blocked: ${conflict.message}`);
    }

    const randomSuffix = Math.floor(100 + Math.random() * 900);
    const datePart = bookingData.startDate.replace(/-/g, '').slice(4);
    const code = `BOK-${datePart}-${randomSuffix}`;
    const newBooking: Booking = {
      ...bookingData,
      id: `book-${Date.now()}`,
      bookingCode: code,
      createdAt: new Date().toISOString(),
    };

    // Optimistic update
    setBookings(prev => [newBooking, ...prev]);

    try {
      // Simpan booking dengan membersihkan field undefined
      await setDoc(doc(db, 'bookings', newBooking.id), cleanForFirestore(newBooking));

      if (isRentalBikeReserved(newBooking.status)) {
        setBikes(prev =>
          prev.map(b =>
            b.id === newBooking.bikeId
              ? { ...b, status: 'disewa', totalRentedCount: b.totalRentedCount + 1 }
              : b
          )
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `bookings/${newBooking.id}`);
      setBookings(prev => prev.filter(booking => booking.id !== newBooking.id));
      throw err;
    }

    return newBooking;
  };

  const updateBooking = async (id: string, updatedFields: Partial<Booking>) => {
    const currentBooking = bookings.find(b => b.id === id);
    if (!currentBooking) return;
    const previousBikes = bikes;
    const bikeWrites: Promise<unknown>[] = [];

    const targetBikeId = updatedFields.bikeId || currentBooking.bikeId;
    const targetDate = updatedFields.startDate || currentBooking.startDate;
    const targetStart = updatedFields.startTime || currentBooking.startTime;
    const targetEnd = updatedFields.endTime || currentBooking.endTime;
    const targetBike = bikes.find(b => b.id === targetBikeId);

    if (
      (updatedFields.bikeId && updatedFields.bikeId !== currentBooking.bikeId) ||
      (updatedFields.startDate && updatedFields.startDate !== currentBooking.startDate) ||
      (updatedFields.startTime && updatedFields.startTime !== currentBooking.startTime) ||
      (updatedFields.endTime && updatedFields.endTime !== currentBooking.endTime)
    ) {
      const conflict = checkBikeBookingConflict(
        targetBikeId,
        targetDate,
        targetStart,
        targetEnd,
        bookings,
        targetBike,
        id
      );

      if (conflict.hasConflict) {
        alert(`GAGAL UPDATE BOOKING: ${conflict.message}`);
        throw new Error(`Booking conflict on update: ${conflict.message}`);
      }
    }

    const newStatus = updatedFields.status || currentBooking.status;
    const finalBikeId = updatedFields.bikeId || currentBooking.bikeId;

    if (updatedFields.bikeId && updatedFields.bikeId !== currentBooking.bikeId) {
      setBikes(bikeList =>
        bikeList.map(bike => {
          if (bike.id === currentBooking.bikeId) {
            return isRentalBikeReserved(currentBooking.status) ? { ...bike, status: 'tersedia' } : bike;
          }
          if (bike.id === updatedFields.bikeId) {
            return isRentalBikeReserved(newStatus)
              ? {
                  ...bike,
                  status: 'disewa',
                  totalRentedCount: isRentalBikeReserved(currentBooking.status)
                    ? bike.totalRentedCount
                    : bike.totalRentedCount + 1,
                }
              : { ...bike, status: 'tersedia' };
          }
          return bike;
        })
      );
      if (isRentalBikeReserved(currentBooking.status)) {
        bikeWrites.push(updateDoc(doc(db, 'bikes', currentBooking.bikeId), { status: 'tersedia' }));
      }
      const newBikeObj = bikes.find(b => b.id === updatedFields.bikeId);
      bikeWrites.push(updateDoc(doc(db, 'bikes', updatedFields.bikeId), {
        status: isRentalBikeReserved(newStatus) ? 'disewa' : 'tersedia',
        totalRentedCount: isRentalBikeReserved(newStatus) && !isRentalBikeReserved(currentBooking.status)
          ? (newBikeObj?.totalRentedCount || 0) + 1
          : (newBikeObj?.totalRentedCount || 0),
      }));
    } else if (updatedFields.status && updatedFields.status !== currentBooking.status) {
      setBikes(bikeList =>
        bikeList.map(bike => {
          if (bike.id === finalBikeId) {
            if (newStatus === 'selesai' || newStatus === 'dibatalkan') {
              return { ...bike, status: 'tersedia' };
            }
            if (isRentalBikeReserved(newStatus)) {
              return {
                ...bike,
                status: 'disewa',
                totalRentedCount: !isRentalBikeReserved(currentBooking.status)
                  ? bike.totalRentedCount + 1
                  : bike.totalRentedCount,
              };
            }
          }
          return bike;
        })
      );
      if (newStatus === 'selesai' || newStatus === 'dibatalkan') {
        bikeWrites.push(updateDoc(doc(db, 'bikes', finalBikeId), { status: 'tersedia' }));
      } else if (isRentalBikeReserved(newStatus)) {
        const curBike = bikes.find(b => b.id === finalBikeId);
        bikeWrites.push(updateDoc(doc(db, 'bikes', finalBikeId), {
          status: 'disewa',
          totalRentedCount: !isRentalBikeReserved(currentBooking.status)
            ? (curBike?.totalRentedCount || 0) + 1
            : (curBike?.totalRentedCount || 0),
        }));
      }
    }

    setBookings(prev =>
      prev.map(b => (b.id === id ? { ...b, ...updatedFields } : b))
    );

    try {
      await Promise.all([
        ...bikeWrites,
        updateDoc(doc(db, 'bookings', id), cleanForFirestore(updatedFields)),
      ]);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bookings/${id}`);
      setBookings(prev => prev.map(b => b.id === id ? currentBooking : b));
      setBikes(previousBikes);
      throw err;
    }
  };

  const updateBookingStatus = async (
    id: string,
    status: BookingStatus,
    returnDetails?: string | Partial<Booking>
  ) => {
    const b = bookings.find(item => item.id === id);
    if (!b) return;
    const previousBikes = bikes;
    const bikeWrites: Promise<unknown>[] = [];

    const detailsObj: Partial<Booking> =
      typeof returnDetails === 'string'
        ? { returnedAt: returnDetails }
        : returnDetails || {};

    const updated: Booking = { ...b, ...detailsObj, status };

    if (status === 'selesai') {
      if (!updated.returnedAt) updated.returnedAt = new Date().toISOString();
      setBikes(bikeList =>
        bikeList.map(bike =>
          bike.id === b.bikeId ? { ...bike, status: 'tersedia' } : bike
        )
      );
      bikeWrites.push(updateDoc(doc(db, 'bikes', b.bikeId), { status: 'tersedia' }));
    } else if (status === 'booking' || status === 'sedang di luar' || status === 'aktif') {
      const curBike = bikes.find(x => x.id === b.bikeId);
      const wasPending = b.status === 'pending';
      setBikes(bikeList =>
        bikeList.map(bike =>
          bike.id === b.bikeId
            ? { ...bike, status: 'disewa', totalRentedCount: wasPending ? bike.totalRentedCount + 1 : bike.totalRentedCount }
            : bike
        )
      );
      bikeWrites.push(updateDoc(doc(db, 'bikes', b.bikeId), {
        status: 'disewa',
        totalRentedCount: wasPending ? (curBike?.totalRentedCount || 0) + 1 : (curBike?.totalRentedCount || 0),
      }));
    } else if (status === 'dibatalkan') {
      setBikes(bikeList =>
        bikeList.map(bike =>
          bike.id === b.bikeId && bike.status === 'disewa'
            ? { ...bike, status: 'tersedia' }
            : bike
        )
      );
      bikeWrites.push(updateDoc(doc(db, 'bikes', b.bikeId), { status: 'tersedia' }));
    }

    setBookings(prev =>
      prev.map(item => (item.id === id ? updated : item))
    );

    try {
      const payloadToUpdate = cleanForFirestore({ ...detailsObj, status });
      await Promise.all([
        ...bikeWrites,
        updateDoc(doc(db, 'bookings', id), payloadToUpdate),
      ]);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bookings/${id}`);
      setBookings(prev => prev.map(item => item.id === id ? b : item));
      setBikes(previousBikes);
      throw err;
    }
  };

  const updateBookingGroupStatus = async (
    ids: string[],
    status: 'booking' | 'sedang di luar',
    details: Partial<Booking> = {}
  ) => {
    const uniqueIds = [...new Set(ids)];
    const idSet = new Set(uniqueIds);
    const selectedBookings = bookings.filter(booking => idSet.has(booking.id));
    if (selectedBookings.length === 0) return;

    const previousBookings = new Map<string, Booking>(
      selectedBookings.map(booking => [booking.id, booking] as const)
    );
    const pendingBikeIds = status === 'booking'
      ? new Set(selectedBookings.filter(booking => booking.status === 'pending').map(booking => booking.bikeId))
      : new Set<string>();
    const previousBikes = new Map<string, Bike>(
      bikes
        .filter(bike => pendingBikeIds.has(bike.id))
        .map(bike => [bike.id, bike] as const)
    );
    const updatedFields = { ...details, status };

    setBookings(previous =>
      previous.map(booking => idSet.has(booking.id) ? { ...booking, ...updatedFields } : booking)
    );
    if (pendingBikeIds.size > 0) {
      setBikes(previous =>
        previous.map(bike => pendingBikeIds.has(bike.id)
          ? {
              ...bike,
              status: 'disewa',
              totalRentedCount: bike.totalRentedCount + 1,
            }
          : bike)
      );
    }

    try {
      await updateBookingGroup(uniqueIds, status, cleanForFirestore(details));
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'bookings/group');
      setBookings(previous =>
        previous.map(booking => previousBookings.get(booking.id) || booking)
      );
      setBikes(previous =>
        previous.map(bike => previousBikes.get(bike.id) || bike)
      );
      throw error;
    }
  };

  // Revisi Poin 1: ACC Seluruh Rombongan Sekaligus
  const accGroupBookings = async (groupBookingCode: string, staffName: string = 'Staff Kravent Bike') => {
    const targetBookings = bookings.filter(
      b => b.groupBookingCode === groupBookingCode && b.status === 'pending'
    );
    if (targetBookings.length === 0) return;

    const nowIso = new Date().toISOString();
    const bikeIds = targetBookings.map(b => b.bikeId);
    const previousBookings = bookings;
    const previousBikes = bikes;

    // Update state bookings
    setBookings(prev =>
      prev.map(b =>
        b.groupBookingCode === groupBookingCode && b.status === 'pending'
          ? { ...b, status: 'booking', approvedAt: nowIso, approvedBy: staffName, handoverBy: staffName }
          : b
      )
    );

    // Update state bikes to 'disewa'
    setBikes(prev =>
      prev.map(b =>
        bikeIds.includes(b.id)
          ? { ...b, status: 'disewa', totalRentedCount: b.status !== 'disewa' ? b.totalRentedCount + 1 : b.totalRentedCount }
          : b
      )
    );

    // Sync database
    try {
      await Promise.all(targetBookings.flatMap(b => [
        updateDoc(doc(db, 'bookings', b.id), {
          status: 'booking',
          approvedAt: nowIso,
          approvedBy: staffName,
          handoverBy: staffName,
        }),
        updateDoc(doc(db, 'bikes', b.bikeId), { status: 'disewa' }),
      ]));
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `bookings/group/${groupBookingCode}`);
      setBookings(previousBookings);
      setBikes(previousBikes);
      throw error;
    }
  };

  // Mulai Rombongan (Status menjadi 'sedang di luar')
  const startGroupBookings = async (groupBookingCode: string, staffName: string = 'Staff Kravent Bike') => {
    const targetBookings = bookings.filter(
      b => b.groupBookingCode === groupBookingCode && b.status === 'booking'
    );
    if (targetBookings.length === 0) return;

    const actualStartDate = getTodayDateStr();
    const actualStartTime = getCurrentTimeStr();
    const previousBookings = bookings;
    setBookings(prev =>
      prev.map(b =>
        b.groupBookingCode === groupBookingCode && b.status === 'booking'
          ? { ...b, status: 'sedang di luar', actualStartDate, actualStartTime, handoverBy: staffName }
          : b
      )
    );

    try {
      await Promise.all(targetBookings.map(b =>
        updateDoc(doc(db, 'bookings', b.id), {
          status: 'sedang di luar',
          actualStartDate,
          actualStartTime,
          handoverBy: staffName,
        })
      ));
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `bookings/group/${groupBookingCode}`);
      setBookings(previousBookings);
      throw error;
    }
  };

  // Revisi Poin 4: Tukar Sepeda Persepeda (Bukan Rombongan)
  const swapBookingBike = async (bookingId: string, newBikeId: string, staffName: string = 'Staff Kravent Bike') => {
    const targetBooking = bookings.find(b => b.id === bookingId);
    if (!targetBooking) return;
    const oldBike = bikes.find(b => b.id === targetBooking.bikeId);
    const newBike = bikes.find(b => b.id === newBikeId);
    if (!newBike) return;

    const nowIso = new Date().toISOString();
    const previousBookings = bookings;
    const previousBikes = bikes;
    const updatedBooking: Booking = {
      ...targetBooking,
      bikeId: newBike.id,
      bikeName: newBike.name,
      bikeImage: newBike.imageUrl,
      swappedFromBikeId: oldBike?.id,
      swappedFromBikeName: oldBike?.name,
      swappedAt: nowIso,
      handoverBy: staffName,
    };

    // Update state
    setBookings(prev => prev.map(b => (b.id === bookingId ? updatedBooking : b)));
    setBikes(prev =>
      prev.map(b => {
        if (oldBike && b.id === oldBike.id) return { ...b, status: 'tersedia' };
        if (b.id === newBike.id) return { ...b, status: 'disewa' };
        return b;
      })
    );

    // Sync database
    try {
      if (oldBike) {
        await updateDoc(doc(db, 'bikes', oldBike.id), { status: 'tersedia' });
      }
      await updateDoc(doc(db, 'bikes', newBike.id), { status: 'disewa' });
      await updateDoc(doc(db, 'bookings', bookingId), cleanForFirestore({
        bikeId: newBike.id,
        bikeName: newBike.name,
        bikeImage: newBike.imageUrl,
        swappedFromBikeId: oldBike?.id,
        swappedFromBikeName: oldBike?.name,
        swappedAt: nowIso,
        handoverBy: staffName,
      }));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bookings/${bookingId}`);
      setBookings(previousBookings);
      setBikes(previousBikes);
      throw err;
    }
  };

  const deleteBooking = async (id: string) => {
    const previousBooking = bookings.find(b => b.id === id);
    setBookings(prev => prev.filter(b => b.id !== id));
    try {
      await deleteDoc(doc(db, 'bookings', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `bookings/${id}`);
      if (previousBooking) {
        setBookings(prev => prev.some(b => b.id === id)
          ? prev
          : [previousBooking, ...prev]);
      }
      throw err;
    }
  };

  const addExpense = async (expenseData: Omit<Expense, 'id'>) => {
    const newExpense: Expense = {
      ...expenseData,
      id: `exp-${Date.now()}`,
    };
    setExpenses(prev => [newExpense, ...prev]);
    try {
      await setDoc(doc(db, 'expenses', newExpense.id), cleanForFirestore(newExpense));
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `expenses/${newExpense.id}`);
      setExpenses(prev => prev.filter(expense => expense.id !== newExpense.id));
      throw err;
    }
  };

  const deleteExpense = async (id: string) => {
    const previousExpense = expenses.find(expense => expense.id === id);
    setExpenses(prev => prev.filter(e => e.id !== id));
    try {
      await deleteDoc(doc(db, 'expenses', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `expenses/${id}`);
      if (previousExpense) {
        setExpenses(prev => prev.some(expense => expense.id === id)
          ? prev
          : [...prev, previousExpense].sort((a, b) => (b.date || '').localeCompare(a.date || '')));
      }
      throw err;
    }
  };

  const updateFinancialSettings = async (settings: Partial<FinancialSettings>) => {
    const previousSettings = financialSettings;
    const nextSettings: FinancialSettings = {
      ...previousSettings,
      ...settings,
      partner1Name: settings.partner1Name?.trim() || previousSettings.partner1Name,
      partner2Name: settings.partner2Name?.trim() || previousSettings.partner2Name,
    };
    setFinancialSettings(nextSettings);
    try {
      await setDoc(doc(db, 'financial_settings', 'default'), cleanForFirestore(nextSettings), { merge: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'financial_settings/default');
      setFinancialSettings(previousSettings);
      throw err;
    }
  };

  const resetToDefaults = async () => {
    setBikes(INITIAL_BIKES);
    setBookings(INITIAL_BOOKINGS);
    setExpenses(INITIAL_EXPENSES);
    setFinancialSettings(INITIAL_FINANCIAL_SETTINGS);
    setSelectedMonth(getTodayDateStr().slice(0, 7));

    try {
      // Reset database
      for (const b of INITIAL_BIKES) {
        await setDoc(doc(db, 'bikes', b.id), cleanForFirestore(b));
      }
      for (const b of INITIAL_BOOKINGS) {
        await setDoc(doc(db, 'bookings', b.id), cleanForFirestore(b));
      }
      await setDoc(doc(db, 'financial_settings', 'default'), cleanForFirestore(INITIAL_FINANCIAL_SETTINGS));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'reset');
      throw err;
    }
  };

  const clearAllProductionData = async () => {
    try {
      await clearProductionData();
      setBookings([]);
      setExpenses([]);
      setBikes(prev => prev.map(b => ({ ...b, status: 'tersedia', totalRentedCount: 0 })));

      // Bersihkan cache storage lokal setelah database berhasil dikosongkan.
      if (typeof window !== 'undefined') {
        try {
          const keys = [
            'kravent_bookings_zero_v2',
            'kravent_expenses_zero_v2',
            'kravent_bookings',
            'kravent_expenses',
            STORAGE_KEYS.BOOKINGS,
            STORAGE_KEYS.EXPENSES
          ];
          keys.forEach(k => localStorage.removeItem(k));
        } catch {
          // ignore
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'clearAllProductionData');
      throw err;
    }
  };

  // Referensi tanggal sistem sekarang (hari ini dan selanjutnya)
  const todayStr = getTodayDateStr();

  // Hitungan unit sepeda keluar
  const bikesOutToday = useMemo(() => {
    return bookings.filter(b => {
      if (b.status === 'dibatalkan') return false;
      const bDate = b.actualReturnDate || b.startDate;
      return bDate === todayStr;
    }).length;
  }, [bookings, todayStr]);

  // Minggu ini
  const currentWeekRange = useMemo(() => {
    return getMondaySundayWeekRange(todayStr);
  }, [todayStr]);

  const bikesOutThisWeek = useMemo(() => {
    return bookings.filter(b => {
      if (b.status === 'dibatalkan') return false;
      const bDate = b.actualReturnDate || b.startDate;
      return bDate >= currentWeekRange.mondayStr && bDate <= currentWeekRange.sundayStr;
    }).length;
  }, [bookings, currentWeekRange]);

  // Bulan ini
  const bikesOutThisMonth = useMemo(() => {
    return bookings.filter(b => {
      if (b.status === 'dibatalkan') return false;
      const bDate = b.actualReturnDate || b.startDate;
      return bDate.startsWith(selectedMonth);
    }).length;
  }, [bookings, selectedMonth]);

  // Omzet pendapatan riil
  const todayRevenue = useMemo(() => {
    return bookings
      .filter(b => {
        if (b.status === 'dibatalkan') return false;
        const bDate = b.actualReturnDate || b.startDate;
        return bDate === todayStr && (b.status === 'selesai' || b.paymentStatus === 'lunas');
      })
      .reduce((sum, b) => sum + getBookingTotalPrice(b), 0);
  }, [bookings, todayStr]);

  const thisWeekRevenue = useMemo(() => {
    return bookings
      .filter(b => {
        if (b.status === 'dibatalkan') return false;
        const bDate = b.actualReturnDate || b.startDate;
        return (
          bDate >= currentWeekRange.mondayStr &&
          bDate <= currentWeekRange.sundayStr &&
          (b.status === 'selesai' || b.paymentStatus === 'lunas')
        );
      })
      .reduce((sum, b) => sum + getBookingTotalPrice(b), 0);
  }, [bookings, currentWeekRange]);

  const thisMonthRevenue = useMemo(() => {
    return bookings
      .filter(b => {
        if (b.status === 'dibatalkan') return false;
        const bDate = b.actualReturnDate || b.startDate;
        return (
          bDate.startsWith(selectedMonth) &&
          (b.status === 'selesai' || b.paymentStatus === 'lunas')
        );
      })
      .reduce((sum, b) => sum + getBookingTotalPrice(b), 0);
  }, [bookings, selectedMonth]);

  // Potensi omzet berjalan
  const pendingPotentialRevenue = useMemo(() => {
    return bookings
      .filter(b => b.status === 'booking' || b.status === 'sedang di luar' || b.status === 'aktif')
      .reduce((sum, b) => sum + b.totalPrice, 0);
  }, [bookings]);

  const activeBookingsCount = useMemo(() => {
    return bookings.filter(b => b.status === 'booking' || b.status === 'sedang di luar' || b.status === 'aktif').length;
  }, [bookings]);

  const availableBikesCount = useMemo(() => {
    return bikes.filter(b => b.status === 'tersedia').length;
  }, [bikes]);

  const maintenanceBikesCount = useMemo(() => {
    return bikes.filter(b => b.status === 'maintenance').length;
  }, [bikes]);

  // Financial Breakdown calculations
  const financialBreakdown = useMemo<FinancialBreakdown>(() => {
    const grossRevenue = thisMonthRevenue;
    const monthlyCapital = Number(financialSettings.monthlyCapitalByMonth?.[selectedMonth] ?? 0);
    const calculated = calculateFinancialBreakdown(grossRevenue, financialSettings, monthlyCapital);
    const {
      maintenanceAllocation,
      contentAllocation,
      operationalAllocation,
      netProfit,
      partner1Share,
      partner2Share,
    } = calculated;
    const totalAllocations =
      maintenanceAllocation + contentAllocation + operationalAllocation;

    const monthExpenses = expenses.filter(e => e.date.startsWith(selectedMonth));
    const actualMaintenanceSpent = monthExpenses
      .filter(e => e.category === 'mentenest')
      .reduce((sum, e) => sum + e.amount, 0);
    const actualContentSpent = monthExpenses
      .filter(e => e.category === 'konten')
      .reduce((sum, e) => sum + e.amount, 0);
    const actualOperationalSpent = monthExpenses
      .filter(e => e.category === 'pengeluaran')
      .reduce((sum, e) => sum + e.amount, 0);

    const totalActualExpenses =
      actualMaintenanceSpent + actualContentSpent + actualOperationalSpent;
    const actualNetProfit = netProfit;
    const actualPartner1Share = partner1Share;
    const actualPartner2Share = partner2Share;

    return {
      grossRevenue,
      capitalAmount: monthlyCapital,
      maintenanceAllocation,
      contentAllocation,
      operationalAllocation,
      totalAllocations,
      netProfit,
      partner1Share,
      partner2Share,
      actualMaintenanceSpent,
      actualContentSpent,
      actualOperationalSpent,
      totalActualExpenses,
      actualNetProfit,
      actualPartner1Share,
      actualPartner2Share,
    };
  }, [thisMonthRevenue, expenses, selectedMonth, financialSettings]);

  return (
    <AppContext.Provider
      value={{
        currentRole,
        setCurrentRole,
        authenticateStaff,
        bikes,
        bookings,
        expenses,
        financialSettings,
        addBike,
        updateBike,
        deleteBike,
        updateBikeStatus,
        addBooking,
        updateBooking,
        updateBookingStatus,
        updateBookingGroupStatus,
        accGroupBookings,
        startGroupBookings,
        swapBookingBike,
        deleteBooking,
        addExpense,
        deleteExpense,
        updateFinancialSettings,
        resetToDefaults,
        clearAllProductionData,
        forceSyncCloud,
        isCloudConnected,
        isCloudSyncing,
        lastCloudSyncTime,
        bikesOutToday,
        bikesOutThisWeek,
        bikesOutThisMonth,
        todayRevenue,
        thisWeekRevenue,
        thisMonthRevenue,
        pendingPotentialRevenue,
        activeBookingsCount,
        availableBikesCount,
        maintenanceBikesCount,
        financialBreakdown,
        selectedMonth,
        setSelectedMonth,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
