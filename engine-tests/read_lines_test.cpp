// The block-wise line reader of patches/kicad/0031-is1-files-read-in-blocks.patch against KiCad's own
// byte-wise loop. read-lines.test.ts takes the patch's functions out of it (by_block.inc, members.inc)
// and builds this file with them.
//   read-lines-test cases | read-lines-test compare <file>... | read-lines-test time <file>
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <memory>
#include <random>
#include <stdexcept>
#include <string>
#include <vector>

#define THROW_IO_ERROR( msg ) throw std::runtime_error( msg )
#define _( s ) s
#define wxASSERT( c ) do { if( !( c ) ) throw std::logic_error( #c ); } while( 0 )
#define LINE_READER_LINE_DEFAULT_MAX 16000000
#define LINE_READER_LINE_INITIAL_SIZE 5000

// KiCad's LINE_READER (common/richio.cpp), without wxString
class LINE_READER
{
public:
    explicit LINE_READER( unsigned aMaxLineLength ) :
            m_length( 0 ), m_lineNum( 0 ), m_line( nullptr ), m_capacity( 0 ), m_maxLineLength( aMaxLineLength )
    {
        if( aMaxLineLength != 0 )
        {
            m_capacity = LINE_READER_LINE_INITIAL_SIZE;

            if( m_capacity > aMaxLineLength + 1 )
                m_capacity = aMaxLineLength + 1;

            m_line = new char[m_capacity + 5];
            m_line[0] = '\0';
        }
    }

    ~LINE_READER() { delete[] m_line; }

    unsigned Length() const { return m_length; }
    unsigned LineNumber() const { return m_lineNum; }

protected:
    void expandCapacity( unsigned aNewsize )
    {
        if( aNewsize > m_maxLineLength + 1 )
            aNewsize = m_maxLineLength + 1;

        if( aNewsize > m_capacity )
        {
            m_capacity = aNewsize;
            char* bigger = new char[m_capacity + 5];
            wxASSERT( m_capacity >= m_length + 1 );
            memcpy( bigger, m_line, m_length );
            bigger[m_length] = 0;
            delete[] m_line;
            m_line = bigger;
        }
    }

    unsigned m_length;
    unsigned m_lineNum;
    char*    m_line;
    unsigned m_capacity;
    unsigned m_maxLineLength;
};


class FILE_LINE_READER : public LINE_READER
{
public:
    FILE_LINE_READER( FILE* aFile, bool aByBlock, unsigned aMax ) :
            LINE_READER( aMax ), m_fp( aFile ), m_byBlock( aByBlock )
    {
    }

    char*    ReadLine();
    unsigned CountLines();
    long int CurPos();

    void Rewind()
    {
        rewind( m_fp );
        m_lineNum = 0;
        m_blockPos = 0;
        m_blockEnd = 0;
    }

protected:
    FILE* m_fp;

#include "members.inc"
};

#include "by_block.inc"

// KiCad's own loop, the reference
char* FILE_LINE_READER::ReadLine()
{
    if( m_byBlock )
        return readLineByBlock();

    m_length = 0;

    for( ;; )
    {
        if( m_length >= m_maxLineLength )
            THROW_IO_ERROR( _( "Maximum line length exceeded" ) );

        if( m_length >= m_capacity )
            expandCapacity( m_capacity * 2 );

        int cc = getc_unlocked( m_fp );

        if( cc == EOF )
            break;

        m_line[ m_length++ ] = (char) cc;

        if( cc == '\n' )
            break;
    }

    m_line[ m_length ] = 0;
    ++m_lineNum;
    return m_length ? m_line : nullptr;
}


static void fail( const std::string& aWhat, const char* aName )
{
    printf( "FAIL %s: %s\n", aName, aWhat.c_str() );
    exit( 1 );
}


// Both readers over the same file, each line and the state after it; then the counts
static unsigned compare( FILE* aOld, FILE* aNew, unsigned aMax, const char* aName )
{
    FILE_LINE_READER before( aOld, false, aMax );
    FILE_LINE_READER after( aNew, true, aMax );
    unsigned         lines = 0;
    bool             threw = false;

    for( int past = 0; past < 3; )
    {
        std::string errBefore, errAfter;
        char*       a = nullptr;
        char*       b = nullptr;

        try { a = before.ReadLine(); } catch( const std::runtime_error& e ) { errBefore = e.what(); }
        try { b = after.ReadLine(); } catch( const std::runtime_error& e ) { errAfter = e.what(); }

        if( errBefore != errAfter )
            fail( "one of them throws at line " + std::to_string( lines + 1 ), aName );

        if( before.LineNumber() != after.LineNumber() || before.Length() != after.Length() )
            fail( "number or length differ at line " + std::to_string( lines + 1 ), aName );

        if( before.CurPos() != after.CurPos() )
            fail( "position differs at line " + std::to_string( lines + 1 ), aName );

        if( !errBefore.empty() )
        {
            threw = true;
            break;
        }

        if( !a != !b )
            fail( "one of them ends at line " + std::to_string( lines + 1 ), aName );

        if( !a )
        {
            past++;         // at the end, asked again
            continue;
        }

        if( memcmp( a, b, before.Length() + 1 ) )
            fail( "line " + std::to_string( lines + 1 ) + " differs", aName );

        lines++;
    }

    for( FILE_LINE_READER* reader : { &before, &after } )
    {
        bool     countThrew = false;
        unsigned count = 0;

        try { count = reader->CountLines(); } catch( const std::runtime_error& ) { countThrew = true; }

        if( countThrew != threw || ( !threw && count != lines ) )
            fail( "count " + std::to_string( count ) + ", lines " + std::to_string( lines ), aName );

        // Then the file is read from its start again
        if( !threw && ( reader->LineNumber() != 0 || reader->CurPos() != 0 || ( lines > 0 ) != ( reader->ReadLine() != nullptr )
                        || reader->LineNumber() != 1 ) )
            fail( "not at the start after counting", aName );
    }

    return lines;
}


static void compareText( const std::string& aText, unsigned aMax, const char* aName )
{
    FILE* files[2];

    for( FILE*& f : files )
    {
        f = tmpfile();

        if( !f || fwrite( aText.data(), 1, aText.size(), f ) != aText.size() )
            fail( "no temporary file", aName );

        rewind( f );
    }

    compare( files[0], files[1], aMax, aName );
    fclose( files[0] );
    fclose( files[1] );
}


int main( int argc, char** argv )
{
    const std::string mode = argc > 1 ? argv[1] : "cases";

    if( mode == "cases" )
    {
        const unsigned    max = LINE_READER_LINE_DEFAULT_MAX;
        const std::string nul( "a\0b\n\0\nc", 7 );
        int               n = 0;
        auto check = [&]( const std::string& t, unsigned m, const char* name ) { compareText( t, m, name ); n++; };

        check( "", max, "empty" );
        check( "\n", max, "one newline" );
        check( "\n\n\n", max, "newlines" );
        check( "a", max, "no newline" );
        check( "a\nb", max, "last line without newline" );
        check( "a\r\nb\r\n\r\n", max, "CRLF" );
        check( "a\rb\r", max, "CR" );
        check( nul, max, "NUL" );
        check( "\xff\xfe\n\xff", max, "bytes above 127" );

        // Around the block's end and the line buffer's sizes
        for( size_t size : { 4998, 4999, 5000, 5001, 5005, 9999, 10000, 10001, 65534, 65535, 65536, 65537, 131071, 131072, 131073 } )
        {
            check( std::string( size, 'x' ), max, "long line" );
            check( std::string( size, 'x' ) + "\n", max, "long line, newline" );
            check( std::string( size, 'x' ) + "\ny\n", max, "long line, one more" );
            check( std::string( size, '\n' ), max, "many newlines" );
        }

        // Around the longest line allowed
        for( unsigned m : { 1u, 2u, 7u, 100u, 4999u, 5000u, 65535u, 65536u, 65537u } )
        {
            for( int d = -2; d <= 2; d++ )
            {
                if( (int) m + d < 0 )
                    continue;

                check( std::string( m + d, 'x' ), m, "maximum" );
                check( std::string( m + d, 'x' ) + "\n", m, "maximum, newline" );
                check( "\n" + std::string( m + d, 'x' ) + "\ny", m, "maximum, second line" );
            }
        }

        std::mt19937 rnd( 7 );

        for( int i = 0; i < 400; i++ )
        {
            std::string t;
            int         longest = i % 4 == 0 ? 90000 : i % 4 == 1 ? 6000 : 80;
            size_t      size = rnd() % 300000;

            while( t.size() < size )
                t += std::string( rnd() % longest, (char) rnd() ) + ( rnd() % 50 ? "\n" : "\r\n" );

            if( rnd() % 2 )
                t += "end";

            check( t, i % 5 == 0 ? 5000 + rnd() % 80000 : max, "random" );
        }

        printf( "OK %d cases\n", n );
        return 0;
    }

    for( int i = 2; i < argc; i++ )
    {
        FILE* a = fopen( argv[i], "rt" );
        FILE* b = fopen( argv[i], "rt" );

        if( !a || !b )
            fail( "can't be opened", argv[i] );

        if( mode == "compare" )
        {
            printf( "OK %u lines %s\n", compare( a, b, LINE_READER_LINE_DEFAULT_MAX, argv[i] ), argv[i] );
        }
        else
        {
            for( bool block : { false, true } )
            {
                FILE_LINE_READER reader( block ? b : a, block, LINE_READER_LINE_DEFAULT_MAX );
                auto             t0 = std::chrono::steady_clock::now();
                reader.CountLines();
                auto t1 = std::chrono::steady_clock::now();
                while( reader.ReadLine() ) {}
                auto t2 = std::chrono::steady_clock::now();
                printf( "%s: count %.0f ms, read %.0f ms\n", block ? "blocks" : "KiCad ",
                        std::chrono::duration<double, std::milli>( t1 - t0 ).count(),
                        std::chrono::duration<double, std::milli>( t2 - t1 ).count() );
            }
        }

        fclose( a );
        fclose( b );
    }

    return 0;
}
