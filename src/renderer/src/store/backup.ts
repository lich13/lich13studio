import type { PayloadAction } from '@reduxjs/toolkit'
import { createSlice } from '@reduxjs/toolkit'

export interface RemoteSyncState {
  lastSyncTime: number | null
  syncing: boolean
  lastSyncError: string | null
}

export interface BackupState {
  webdavSync: RemoteSyncState
  localBackupSync: RemoteSyncState
}

const initialState: BackupState = {
  webdavSync: {
    lastSyncTime: null,
    syncing: false,
    lastSyncError: null
  },
  localBackupSync: {
    lastSyncTime: null,
    syncing: false,
    lastSyncError: null
  }
}

const backupSlice = createSlice({
  name: 'backup',
  initialState,
  reducers: {
    setWebDAVSyncState: (state, action: PayloadAction<Partial<RemoteSyncState>>) => {
      state.webdavSync = { ...state.webdavSync, ...action.payload }
    },
    setLocalBackupSyncState: (state, action: PayloadAction<Partial<RemoteSyncState>>) => {
      state.localBackupSync = { ...state.localBackupSync, ...action.payload }
    }
  }
})

export const { setWebDAVSyncState, setLocalBackupSyncState } = backupSlice.actions
export default backupSlice.reducer
