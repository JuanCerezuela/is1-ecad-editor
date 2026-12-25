// PGM_BASE::PreloadDesignBlockLibraries() of patches/kicad/0038, taken out of the patch by design-block-preload.test.ts (preload.inc), with
// stand-ins for KiCad: what is asked for while a preload runs isn't dropped.
#include <atomic>
#include <chrono>
#include <cstdio>
#include <future>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#define _( s ) s
using namespace std::chrono_literals;
static std::mutex               s_log;
static std::vector<std::string> s_did;
static void did( const std::string& a ) { std::lock_guard<std::mutex> l( s_log ); s_did.push_back( a ); }

static std::atomic<int> s_project{ 0 };
struct DESIGN_BLOCK_LIBRARY_ADAPTER
{
    std::atomic<int> polls{ 0 };
    void AsyncLoad() { polls = 0; did( "load " + std::to_string( s_project.load() ) ); }
    std::optional<float> AsyncLoadProgress() { return ++polls >= 2 ? 1.0f : 0.1f; }     // two steps of 150 ms
    void AbortAsyncLoad() { did( "abort" ); }
    void BlockUntilLoaded() {}
};
struct PROJECT { DESIGN_BLOCK_LIBRARY_ADAPTER a; DESIGN_BLOCK_LIBRARY_ADAPTER* DesignBlockLibs() { return &a; } };
enum { FRAME_SCH, FRAME_PCB_EDITOR, MAIL_RELOAD_LIB };
struct KIWAY
{
    PROJECT p;
    PROJECT& Prj() { return p; }
    void ExpressMail( int f, int, std::string&, void*, bool ) { did( f == FRAME_SCH ? "tell sch" : "tell pcb" ); }
};
struct BACKGROUND_JOB_REPORTER { void Report( const char* ) {} void SetCurrentProgress( float ) {} };
struct BACKGROUND_JOB { std::shared_ptr<BACKGROUND_JOB_REPORTER> m_reporter = std::make_shared<BACKGROUND_JOB_REPORTER>(); };
static std::atomic<int> s_jobs{ 0 };
struct MONITOR
{
    std::shared_ptr<BACKGROUND_JOB> Create( const char* ) { ++s_jobs; return std::make_shared<BACKGROUND_JOB>(); }
    void Remove( std::shared_ptr<BACKGROUND_JOB> j ) { if( j ) --s_jobs; }
};
struct PGM_BASE
{
    MONITOR monitor;
    MONITOR& GetBackgroundJobMonitor() { return monitor; }
    std::shared_ptr<BACKGROUND_JOB> m_libraryPreloadBackgroundJob;
    std::future<void> m_libraryPreloadReturn;
    std::atomic_bool m_libraryPreloadInProgress{ false }, m_libraryPreloadAbort{ false };
    void PreloadDesignBlockLibraries( KIWAY* );
};
static PGM_BASE s_pgm;
static PGM_BASE& Pgm() { return s_pgm; }
#include "preload.inc"

static int s_failed = 0;
static void expect( const char* what, const std::vector<std::string>& want )
{
    s_pgm.m_libraryPreloadReturn.wait();
    std::string got, exp;
    for( auto& x : s_did ) got += x + "; ";
    for( auto& x : want ) exp += x + "; ";
    if( got != exp || s_jobs != 0 || s_pgm.m_libraryPreloadInProgress ) { ++s_failed; std::printf( "%s: %s(jobs %d) instead of %s\n", what, got.c_str(), s_jobs.load(), exp.c_str() ); }
    s_did.clear();
}
int main()
{
    KIWAY k;
    s_pgm.PreloadDesignBlockLibraries( &k );
    expect( "one", { "load 0", "tell sch", "tell pcb" } );

    s_pgm.PreloadDesignBlockLibraries( &k );
    std::this_thread::sleep_for( 50ms );
    s_project = 1;                                  // the project is opened, and asks three times
    for( int i = 0; i < 3; ++i ) s_pgm.PreloadDesignBlockLibraries( &k );
    expect( "asked meanwhile", { "load 0", "load 1", "tell sch", "tell pcb" } );

    s_pgm.PreloadDesignBlockLibraries( &k );
    std::this_thread::sleep_for( 50ms );
    s_pgm.PreloadDesignBlockLibraries( &k );
    s_pgm.m_libraryPreloadAbort = true;             // KiCad ends: nothing begins again
    expect( "ended", { "load 1", "abort", "tell sch", "tell pcb" } );

    // Asked at any moment, also at the very end of one: the last project's libraries are always loaded.
    for( int i = 2; i < 14; ++i )
    {
        s_pgm.PreloadDesignBlockLibraries( &k );
        std::this_thread::sleep_for( std::chrono::milliseconds( 292 + i * 2 ) );
        s_project = i;
        s_pgm.PreloadDesignBlockLibraries( &k );
        s_pgm.m_libraryPreloadReturn.wait();
        std::lock_guard<std::mutex> l( s_log );
        std::string last;
        for( auto& x : s_did ) if( x.starts_with( "load" ) ) last = x;
        if( last != "load " + std::to_string( i ) || s_jobs != 0 ) { ++s_failed; std::printf( "at the end %d: %s\n", i, last.c_str() ); }
        s_did.clear();
    }
    if( !s_failed ) std::puts( "OK" );
    return s_failed ? 1 : 0;
}
