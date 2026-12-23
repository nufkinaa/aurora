package com.auroratv

import android.content.SharedPreferences
import android.content.pm.PackageInstaller
import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** When the list of what Android compiles goes in with an update (UpdateProfile.kt). */
class UpdateProfileTest {
  private class Kept : SharedPreferences, SharedPreferences.Editor {
    private val kept = HashMap<String, Any?>()
    override fun getAll() = kept
    override fun getBoolean(key: String, other: Boolean) = kept[key] as Boolean? ?: other
    override fun getString(key: String, other: String?) = other
    override fun getStringSet(key: String, other: MutableSet<String>?) = other
    override fun getInt(key: String, other: Int) = other
    override fun getLong(key: String, other: Long) = other
    override fun getFloat(key: String, other: Float) = other
    override fun contains(key: String) = key in kept
    override fun edit() = this
    override fun registerOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) {}
    override fun unregisterOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) {}
    override fun putString(key: String, v: String?) = this
    override fun putStringSet(key: String, v: MutableSet<String>?) = this
    override fun putInt(key: String, v: Int) = this
    override fun putLong(key: String, v: Long) = this
    override fun putFloat(key: String, v: Float) = this
    override fun putBoolean(key: String, v: Boolean) = apply { kept[key] = v }
    override fun remove(key: String) = apply { kept.remove(key) }
    override fun clear() = this
    override fun commit() = true
    override fun apply() {}
  }

  private val here = File.createTempFile("aurora", ".dm").also { it.deleteOnExit() }
  private val kept = Kept()

  @Test fun anInstallationThatFailedWithItIsTriedWithoutIt() {
    assertTrue(UpdateProfile.goes(here, kept))
    UpdateProfile.heard(PackageInstaller.STATUS_FAILURE_INVALID, kept)
    assertFalse(UpdateProfile.goes(here, kept))
    UpdateProfile.heard(PackageInstaller.STATUS_FAILURE_ABORTED, kept) // (a No to Android)
    assertFalse(UpdateProfile.goes(here, kept))
  }

  @Test fun andTheUpdateAfterThatHasItAgain() {
    UpdateProfile.goes(here, kept)
    UpdateProfile.heard(PackageInstaller.STATUS_FAILURE, kept)
    UpdateProfile.goes(here, kept)
    UpdateProfile.heard(PackageInstaller.STATUS_SUCCESS, kept)
    assertTrue(UpdateProfile.goes(here, kept))
  }

  @Test fun aFailureWithoutItSaysNothingAboutIt() {
    assertFalse(UpdateProfile.goes(File(here.path + ".gone"), kept))
    UpdateProfile.heard(PackageInstaller.STATUS_FAILURE, kept)
    assertTrue(UpdateProfile.goes(here, kept))
  }
}
