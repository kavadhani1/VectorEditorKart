//! Safe minimal FFI wrapper around Windows built-in `winsqlite3.dll` (SQLite 3.x + FTS5)
//! loaded dynamically from kernel32.dll, requiring zero extra Cargo crates or external DLLs.

use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::path::Path;
use std::sync::OnceLock;

#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryA(lpLibFileName: *const c_char) -> *mut c_void;
    fn GetProcAddress(hModule: *mut c_void, lpProcName: *const c_char) -> *mut c_void;
}

pub const SQLITE_OK: c_int = 0;
pub const SQLITE_ROW: c_int = 100;
pub const SQLITE_DONE: c_int = 101;
pub const SQLITE_NULL: c_int = 5;
const SQLITE_TRANSIENT: isize = -1;

type FnOpen = unsafe extern "C" fn(*const c_char, *mut *mut c_void) -> c_int;
type FnClose = unsafe extern "C" fn(*mut c_void) -> c_int;
type FnErrmsg = unsafe extern "C" fn(*mut c_void) -> *const c_char;
type FnExec = unsafe extern "C" fn(*mut c_void, *const c_char, *const c_void, *mut c_void, *mut *mut c_char) -> c_int;
type FnFree = unsafe extern "C" fn(*mut c_void);
type FnPrepareV2 = unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut *mut c_void, *mut *const c_char) -> c_int;
type FnStep = unsafe extern "C" fn(*mut c_void) -> c_int;
type FnFinalize = unsafe extern "C" fn(*mut c_void) -> c_int;
type FnLastInsertRowid = unsafe extern "C" fn(*mut c_void) -> i64;
type FnBindNull = unsafe extern "C" fn(*mut c_void, c_int) -> c_int;
type FnBindInt64 = unsafe extern "C" fn(*mut c_void, c_int, i64) -> c_int;
type FnBindDouble = unsafe extern "C" fn(*mut c_void, c_int, f64) -> c_int;
type FnBindText = unsafe extern "C" fn(*mut c_void, c_int, *const c_char, c_int, isize) -> c_int;
type FnColumnType = unsafe extern "C" fn(*mut c_void, c_int) -> c_int;
type FnColumnInt64 = unsafe extern "C" fn(*mut c_void, c_int) -> i64;
type FnColumnDouble = unsafe extern "C" fn(*mut c_void, c_int) -> f64;
type FnColumnText = unsafe extern "C" fn(*mut c_void, c_int) -> *const u8;
type FnColumnBytes = unsafe extern "C" fn(*mut c_void, c_int) -> c_int;

struct SqliteApi {
    _hmod: usize,
    open: FnOpen,
    close: FnClose,
    errmsg: FnErrmsg,
    exec: FnExec,
    free: FnFree,
    prepare_v2: FnPrepareV2,
    step: FnStep,
    finalize: FnFinalize,
    last_insert_rowid: FnLastInsertRowid,
    bind_null: FnBindNull,
    bind_int64: FnBindInt64,
    bind_double: FnBindDouble,
    bind_text: FnBindText,
    column_type: FnColumnType,
    column_int64: FnColumnInt64,
    column_double: FnColumnDouble,
    column_text: FnColumnText,
    column_bytes: FnColumnBytes,
}

static SQLITE_API: OnceLock<Result<SqliteApi, String>> = OnceLock::new();

unsafe fn get_symbol<T: Copy>(hmod: *mut c_void, name: &[u8]) -> Result<T, String> {
    let ptr = GetProcAddress(hmod, name.as_ptr() as *const c_char);
    if ptr.is_null() {
        return Err(format!(
            "Missing SQLite export {:?}",
            std::str::from_utf8(&name[..name.len().saturating_sub(1)]).unwrap_or("")
        ));
    }
    Ok(std::mem::transmute_copy(&ptr))
}

fn api() -> Result<&'static SqliteApi, String> {
    let res = SQLITE_API.get_or_init(|| unsafe {
        let mut hmod = LoadLibraryA(b"winsqlite3.dll\0".as_ptr() as *const c_char);
        if hmod.is_null() {
            hmod = LoadLibraryA(b"sqlite3.dll\0".as_ptr() as *const c_char);
        }
        if hmod.is_null() {
            return Err("Failed to load winsqlite3.dll or sqlite3.dll".to_string());
        }

        macro_rules! load_sym {
            ($name:expr, $ty:ty) => {
                get_symbol::<$ty>(hmod, $name)?
            };
        }

        Ok(SqliteApi {
            _hmod: hmod as usize,
            open: load_sym!(b"sqlite3_open\0", FnOpen),
            close: load_sym!(b"sqlite3_close\0", FnClose),
            errmsg: load_sym!(b"sqlite3_errmsg\0", FnErrmsg),
            exec: load_sym!(b"sqlite3_exec\0", FnExec),
            free: load_sym!(b"sqlite3_free\0", FnFree),
            prepare_v2: load_sym!(b"sqlite3_prepare_v2\0", FnPrepareV2),
            step: load_sym!(b"sqlite3_step\0", FnStep),
            finalize: load_sym!(b"sqlite3_finalize\0", FnFinalize),
            last_insert_rowid: load_sym!(b"sqlite3_last_insert_rowid\0", FnLastInsertRowid),
            bind_null: load_sym!(b"sqlite3_bind_null\0", FnBindNull),
            bind_int64: load_sym!(b"sqlite3_bind_int64\0", FnBindInt64),
            bind_double: load_sym!(b"sqlite3_bind_double\0", FnBindDouble),
            bind_text: load_sym!(b"sqlite3_bind_text\0", FnBindText),
            column_type: load_sym!(b"sqlite3_column_type\0", FnColumnType),
            column_int64: load_sym!(b"sqlite3_column_int64\0", FnColumnInt64),
            column_double: load_sym!(b"sqlite3_column_double\0", FnColumnDouble),
            column_text: load_sym!(b"sqlite3_column_text\0", FnColumnText),
            column_bytes: load_sym!(b"sqlite3_column_bytes\0", FnColumnBytes),
        })
    });
    res.as_ref().map_err(|e| e.clone())
}

#[derive(Debug, Clone)]
pub enum SqlParam {
    Null,
    Int(i64),
    Float(f64),
    Text(String),
}

impl From<i64> for SqlParam {
    fn from(v: i64) -> Self { SqlParam::Int(v) }
}
impl From<i32> for SqlParam {
    fn from(v: i32) -> Self { SqlParam::Int(v as i64) }
}
impl From<usize> for SqlParam {
    fn from(v: usize) -> Self { SqlParam::Int(v as i64) }
}
impl From<f64> for SqlParam {
    fn from(v: f64) -> Self { SqlParam::Float(v) }
}
impl From<String> for SqlParam {
    fn from(v: String) -> Self { SqlParam::Text(v) }
}
impl From<&str> for SqlParam {
    fn from(v: &str) -> Self { SqlParam::Text(v.to_string()) }
}
impl<T: Into<SqlParam>> From<Option<T>> for SqlParam {
    fn from(v: Option<T>) -> Self {
        match v {
            Some(x) => x.into(),
            None => SqlParam::Null,
        }
    }
}

pub struct SqliteDb {
    handle: *mut c_void,
    api: &'static SqliteApi,
}

unsafe impl Send for SqliteDb {}

impl Drop for SqliteDb {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe {
                (self.api.close)(self.handle);
            }
            self.handle = std::ptr::null_mut();
        }
    }
}

pub struct SqliteRow<'a> {
    stmt: *mut c_void,
    api: &'static SqliteApi,
    _marker: std::marker::PhantomData<&'a ()>,
}

impl<'a> SqliteRow<'a> {
    pub fn is_null(&self, col: usize) -> bool {
        unsafe { (self.api.column_type)(self.stmt, col as c_int) == SQLITE_NULL }
    }

    pub fn get_i64(&self, col: usize) -> i64 {
        unsafe { (self.api.column_int64)(self.stmt, col as c_int) }
    }

    pub fn get_f64(&self, col: usize) -> f64 {
        unsafe { (self.api.column_double)(self.stmt, col as c_int) }
    }

    pub fn get_string(&self, col: usize) -> String {
        unsafe {
            if self.is_null(col) {
                return String::new();
            }
            let ptr = (self.api.column_text)(self.stmt, col as c_int);
            if ptr.is_null() {
                return String::new();
            }
            let len = (self.api.column_bytes)(self.stmt, col as c_int).max(0) as usize;
            let slice = std::slice::from_raw_parts(ptr, len);
            String::from_utf8_lossy(slice).to_string()
        }
    }

    pub fn get_opt_string(&self, col: usize) -> Option<String> {
        if self.is_null(col) {
            None
        } else {
            Some(self.get_string(col))
        }
    }
}

struct StmtGuard {
    stmt: *mut c_void,
    api: &'static SqliteApi,
}

impl Drop for StmtGuard {
    fn drop(&mut self) {
        if !self.stmt.is_null() {
            unsafe {
                (self.api.finalize)(self.stmt);
            }
        }
    }
}

impl SqliteDb {
    pub fn open(path: &Path) -> Result<Self, String> {
        let api = api()?;
        let path_str = path.to_string_lossy();
        let c_path = CString::new(path_str.as_ref()).map_err(|e| e.to_string())?;
        let mut handle: *mut c_void = std::ptr::null_mut();
        let rc = unsafe { (api.open)(c_path.as_ptr(), &mut handle) };
        if rc != SQLITE_OK || handle.is_null() {
            let msg = if !handle.is_null() {
                let err = unsafe { CStr::from_ptr((api.errmsg)(handle)) }.to_string_lossy().to_string();
                unsafe { (api.close)(handle) };
                err
            } else {
                format!("sqlite3_open failed with code {}", rc)
            };
            return Err(msg);
        }
        Ok(Self { handle, api })
    }

    fn last_error(&self) -> String {
        unsafe {
            let ptr = (self.api.errmsg)(self.handle);
            if ptr.is_null() {
                "Unknown SQLite error".to_string()
            } else {
                CStr::from_ptr(ptr).to_string_lossy().to_string()
            }
        }
    }

    pub fn execute_batch(&self, sql: &str) -> Result<(), String> {
        let c_sql = CString::new(sql).map_err(|e| e.to_string())?;
        let mut err_ptr: *mut c_char = std::ptr::null_mut();
        let rc = unsafe {
            (self.api.exec)(
                self.handle,
                c_sql.as_ptr(),
                std::ptr::null(),
                std::ptr::null_mut(),
                &mut err_ptr,
            )
        };
        if rc != SQLITE_OK {
            let msg = if !err_ptr.is_null() {
                let s = unsafe { CStr::from_ptr(err_ptr) }.to_string_lossy().to_string();
                unsafe { (self.api.free)(err_ptr as *mut c_void) };
                s
            } else {
                self.last_error()
            };
            return Err(format!("SQLite batch error: {}", msg));
        }
        Ok(())
    }

    fn prepare_and_bind(&self, sql: &str, params: &[SqlParam]) -> Result<StmtGuard, String> {
        let c_sql = CString::new(sql).map_err(|e| e.to_string())?;
        let mut stmt: *mut c_void = std::ptr::null_mut();
        let rc = unsafe {
            (self.api.prepare_v2)(
                self.handle,
                c_sql.as_ptr(),
                sql.len() as c_int,
                &mut stmt,
                std::ptr::null_mut(),
            )
        };
        if rc != SQLITE_OK || stmt.is_null() {
            return Err(format!("SQLite prepare failed: {} (SQL: {})", self.last_error(), sql));
        }
        let guard = StmtGuard { stmt, api: self.api };

        for (i, param) in params.iter().enumerate() {
            let idx = (i + 1) as c_int;
            let brc = unsafe {
                match param {
                    SqlParam::Null => (self.api.bind_null)(guard.stmt, idx),
                    SqlParam::Int(v) => (self.api.bind_int64)(guard.stmt, idx, *v),
                    SqlParam::Float(v) => (self.api.bind_double)(guard.stmt, idx, *v),
                    SqlParam::Text(s) => {
                        let bytes = s.as_bytes();
                        (self.api.bind_text)(
                            guard.stmt,
                            idx,
                            bytes.as_ptr() as *const c_char,
                            bytes.len() as c_int,
                            SQLITE_TRANSIENT,
                        )
                    }
                }
            };
            if brc != SQLITE_OK {
                return Err(format!("SQLite bind failed at col {}: {}", idx, self.last_error()));
            }
        }
        Ok(guard)
    }

    pub fn execute(&self, sql: &str, params: &[SqlParam]) -> Result<(), String> {
        let guard = self.prepare_and_bind(sql, params)?;
        let rc = unsafe { (self.api.step)(guard.stmt) };
        if rc != SQLITE_DONE && rc != SQLITE_ROW {
            return Err(format!("SQLite execute failed: {}", self.last_error()));
        }
        Ok(())
    }

    pub fn last_insert_rowid(&self) -> i64 {
        unsafe { (self.api.last_insert_rowid)(self.handle) }
    }

    pub fn query_row<T, F>(&self, sql: &str, params: &[SqlParam], f: F) -> Result<Option<T>, String>
    where
        F: FnOnce(&SqliteRow<'_>) -> T,
    {
        let guard = self.prepare_and_bind(sql, params)?;
        let rc = unsafe { (self.api.step)(guard.stmt) };
        if rc == SQLITE_ROW {
            let row = SqliteRow {
                stmt: guard.stmt,
                api: self.api,
                _marker: std::marker::PhantomData,
            };
            Ok(Some(f(&row)))
        } else if rc == SQLITE_DONE {
            Ok(None)
        } else {
            Err(format!("SQLite query_row failed: {}", self.last_error()))
        }
    }

    pub fn query_map<T, F>(&self, sql: &str, params: &[SqlParam], mut f: F) -> Result<Vec<T>, String>
    where
        F: FnMut(&SqliteRow<'_>) -> T,
    {
        let guard = self.prepare_and_bind(sql, params)?;
        let mut out = Vec::new();
        loop {
            let rc = unsafe { (self.api.step)(guard.stmt) };
            if rc == SQLITE_ROW {
                let row = SqliteRow {
                    stmt: guard.stmt,
                    api: self.api,
                    _marker: std::marker::PhantomData,
                };
                out.push(f(&row));
            } else if rc == SQLITE_DONE {
                break;
            } else {
                return Err(format!("SQLite query_map failed: {}", self.last_error()));
            }
        }
        Ok(out)
    }

    pub fn with_transaction<T, F>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&SqliteDb) -> Result<T, String>,
    {
        self.execute_batch("BEGIN IMMEDIATE;")?;
        match f(self) {
            Ok(val) => {
                self.execute_batch("COMMIT;")?;
                Ok(val)
            }
            Err(e) => {
                let _ = self.execute_batch("ROLLBACK;");
                Err(e)
            }
        }
    }
}
