
# 오류 보고에서 줄 번호를 읽을 수 있게 (난독화 매핑은 app/build/outputs/mapping/release/mapping.txt, 배포 때마다 보관)
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# OkHttp 가 선택적으로 쓰는 보안 라이브러리 (없어도 됨)
-dontwarn okhttp3.internal.platform.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# WorkManager 의 Room 데이터베이스: 광고 라이브러리가 WorkManager 를 끌고 오는데, 코드 줄이기가 생성자를 지워 시작할 때 앱이 꺼졌음 (2026-12-09)
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { <init>(); }
