// The files of one design rules check in the worker (wasm/occ-service/is1_drc_folder.h, patches/pcbjam/0040): real names, removed whatever way
// it ends, never somebody else's folder. drc-folder.test.ts takes the header out of the patch and builds this file with it.
#include "is1_drc_folder.h"

#include <cstdio>
#include <iterator>
#include <stdexcept>

namespace fs = std::filesystem;
static int s_failed = 0, s_checks = 0;
#define CHECK( c ) do { ++s_checks; if( !( c ) ) { ++s_failed; std::printf( "line %d: %s\n", __LINE__, #c ); } } while( 0 )

static bool put( IS1_DRC_FOLDER& f, const fs::path& p, const std::string& t ) { return f.Put( p.string(), t.data(), t.size() ); }
static std::string read( const fs::path& p )
{
    std::ifstream in( p, std::ios::binary );
    return { std::istreambuf_iterator<char>( in ), {} };
}
static void write( const fs::path& p, const std::string& t ) { std::ofstream( p, std::ios::binary ) << t; }

int main( int, char** argv )
{
    const fs::path root = argv[1], project = root / "projects/slug", sub = project / "sub board";
    {
        IS1_DRC_FOLDER f;
        const std::string bytes( "a\0b\r\n\xc3\xa4", 7 );
        CHECK( put( f, sub / "main.kicad_pcb", bytes ) );
        CHECK( read( sub / "main.kicad_pcb" ) == bytes );
        CHECK( put( f, sub / "daughter.kicad_pcb", "" ) && fs::file_size( sub / "daughter.kicad_pcb" ) == 0 );
        CHECK( put( f, project / "main.kicad_pro", "{}" ) );            // above the first one, in a folder made for it
        CHECK( put( f, sub / "main.kicad_pcb", "x" ) && read( sub / "main.kicad_pcb" ) == "x" );
        CHECK( put( f, sub / "deep/er/a.kicad_wks", "y" ) );
        write( sub / "main.kicad_prl", "KiCad's" );
        CHECK( !put( f, "relative.kicad_pcb", "x" ) && !put( f, sub / "", "x" ) );
        CHECK( !put( f, sub / "main.kicad_pcb/x", "x" ) );              // a file where a folder should be
    }
    CHECK( fs::is_empty( root ) );                                       // and nothing is left

    // The same names again, as a second check in the same worker has them; it fails half-way.
    try
    {
        IS1_DRC_FOLDER f;
        CHECK( put( f, sub / "main.kicad_pcb", "2" ) );
        throw std::runtime_error( "the check fails" );
    }
    catch( const std::runtime_error& ) {}
    CHECK( fs::is_empty( root ) );

    // A folder that was there before is nobody's to write into or to remove; one beside it is made and goes.
    fs::create_directories( project );
    write( project / "theirs", "t" );
    {
        IS1_DRC_FOLDER f;
        CHECK( !put( f, project / "main.kicad_pcb", "x" ) );
        CHECK( put( f, sub / "main.kicad_pcb", "x" ) );
        CHECK( !put( f, project / "main.kicad_pro", "x" ) );
    }
    CHECK( read( project / "theirs" ) == "t" && !fs::exists( sub ) && !fs::exists( project / "main.kicad_pcb" ) );

    // A way out through "..", and a link to somewhere else.
    {
        IS1_DRC_FOLDER f;
        CHECK( put( f, root / "a/b/../c/x", "x" ) && fs::exists( root / "a/c/x" ) && !fs::exists( root / "a/b" ) );
    }
    CHECK( !fs::exists( root / "a" ) );
    fs::create_directory_symlink( project, root / "link" );
    {
        IS1_DRC_FOLDER f;
        CHECK( !put( f, root / "link/x", "x" ) );
    }
    CHECK( read( project / "theirs" ) == "t" );
    s_failed ? std::printf( "%d of %d failed\n", s_failed, s_checks ) : std::printf( "OK %d checks\n", s_checks );
    return s_failed ? 1 : 0;
}
