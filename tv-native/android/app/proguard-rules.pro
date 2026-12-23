# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Add any project specific keep options here:

# crash reports are read as they come
-dontobfuscate
-keepattributes SourceFile,LineNumberTable

# made by their names in Aurora's own code or in the layouts of a player
-keep class com.auroratv.** { *; }

# NewPipeExtractor (trailers): its README's rules
-keep class org.mozilla.javascript.** { *; }
-keep class org.mozilla.classfile.ClassFileWriter
-dontwarn org.mozilla.javascript.tools.**
# (its messages to YouTube find their own fields by name; a trailer with dubbed sound broke without them)
-keepclassmembers class * extends com.google.protobuf.GeneratedMessageLite { <fields>; }
# (parts of a desktop's Java that Android does not have, for uses Aurora has not)
-dontwarn java.beans.**
-dontwarn javax.script.**
-dontwarn jdk.dynalink.**
